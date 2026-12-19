'use strict';
// Node-only build and deployment. The installation owns its own backend.json.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

const root = fs.realpathSync(path.join(__dirname, '..'));
const names = ['backend.cjs', 'engine.js', 'guard.js', 'local.html', 'server.cjs', 'ui.js'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = bytes => bytes === null ? null : hash(bytes);
const join = path.join;

function source() {
  // ad8bed5: refuse to extract ranges after an unreviewed upstream change.
  const html = fs.readFileSync(join(root, 'index.html'), 'utf8');
  assert.equal(hash(html), '3e3e2835ae619fc78f08723b133a4f3fcd7c1985773594dc0d1adb0b8176e4f7');
  const lines = html.split(/\r?\n/);
  const part = (from, to) => lines.slice(from - 1, to).join('\n') + '\n';
  const engine = part(916, 926) +
    "function getSelectedLanguageConfig(){return LANG_CONFIGS['zh-CN']}\n" +
    part(1664, 1742) + part(2020, 2036) + part(2942, 2969) + part(3034, 3048) +
    'const CharaTrans={buildTranslationPrompt,buildKeywordsPrompt,getCardCharacterBook,getLorebookEntries,createPngChunk,crc32};\n' +
    "if(typeof module==='object')module.exports=CharaTrans;\n";
  const files = {};
  for (const name of names) {
    files[name] = name === 'engine.js' ? Buffer.from(engine) :
      fs.readFileSync(join(__dirname, 'src', name));
  }
  const page = files['local.html'].toString();
  assert.match(page, /lang="zh-CN"/);
  assert.doesNotMatch(page, /http|[가-힣]| on\w+="/i);
  return files;
}

function outside(directory) {
  const rel = path.relative(root, directory);
  assert(path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep),
    'Use a directory outside the checkout');
  return directory;
}

function directory(arg) {
  const dir = path.resolve(arg);
  assert(fs.lstatSync(dir).isDirectory(), 'Expected a real directory');
  return outside(fs.realpathSync(dir));
}

function fresh(arg) {
  const abs = path.resolve(arg);
  const target = outside(join(fs.realpathSync(path.dirname(abs)), path.basename(abs)));
  fs.mkdirSync(target, { mode: 0o700 });
  return target;
}

function read(dir, name) {
  const file = join(dir, name);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  assert(stat.isFile(), 'Expected a regular file: ' + name);
  return fs.readFileSync(file);
}

function runtime(dir) {
  const files = {};
  for (const name of names) {
    files[name] = read(dir, name);
    assert(files[name], 'Missing ' + name);
  }
  return files;
}

function write(dir, name, data) {
  fs.writeFileSync(join(dir, name), data, { flag: 'wx' });
  assert.equal(hash(read(dir, name)), hash(data));
}

function build(target) {
  const files = source();
  const dir = fresh(target);
  for (const name of names) write(dir, name, files[name]);
  write(dir, 'LICENSE', fs.readFileSync(join(root, 'LICENSE')));
}

function compare(target, files) {
  return names.flatMap(name => {
    const old = read(target, name);
    return digest(old) === hash(files[name]) ? [] :
      [{ name, before: digest(old), after: hash(files[name]) }];
  });
}

function replace(dir, name, current, data) {
  assert.equal(digest(read(dir, name)), current, 'File changed: ' + name);
  if (data === null) {
    fs.unlinkSync(join(dir, name));
  } else {
    const tmp = name + '.' + randomUUID() + '.tmp';
    write(dir, tmp, data);
    try {
      assert.equal(digest(read(dir, name)), current);
      fs.renameSync(join(dir, tmp), join(dir, name));
    } finally {
      if (fs.existsSync(join(dir, tmp))) fs.unlinkSync(join(dir, tmp));
    }
  }
  assert.equal(digest(read(dir, name)), digest(data));
}

function rollback(backup, target) {
  const changes = JSON.parse(read(backup, 'changes.json'));
  assert(Array.isArray(changes) && new Set(changes.map(c => c.name)).size === changes.length);
  const pending = [];
  for (const { name, before, after } of changes) {
    assert(names.includes(name) && /^[a-f0-9]{64}$/.test(after));
    const data = read(backup, name);
    assert.equal(digest(data), before);
    const current = digest(read(target, name));
    if (current === before) continue;
    assert.equal(current, after, 'Refusing to overwrite drift: ' + name);
    pending.push({ name, after, data });
  }
  for (const { name, after, data } of pending) replace(target, name, after, data);
  console.log('Restored:', pending.length);
}

function sync(bundle, target, backupPath) {
  const files = runtime(bundle);
  const expected = source();
  for (const name of names) assert.equal(hash(files[name]), hash(expected[name]), 'Rebuild ' + name);
  const changes = compare(target, files);
  console.log('Differences:', changes.length, ...changes.map(c => c.name));
  if (!changes.length || !backupPath) return;
  const backup = fresh(backupPath);
  for (const { name, before } of changes) {
    const old = read(target, name);
    assert.equal(digest(old), before);
    if (old !== null) write(backup, name, old);
  }
  write(backup, 'changes.json', JSON.stringify(changes, null, 2));
  try {
    for (const { name, before } of changes) replace(target, name, before, files[name]);
    assert.equal(compare(target, files).length, 0);
  } catch (err) {
    rollback(backup, target);
    throw err;
  }
  console.log('Verified:', changes.length);
}

function test(installed, browser) {
  const files = installed ? runtime(directory(installed)) : source();
  const temp = outside(fs.realpathSync(os.tmpdir()));
  const dir = fs.mkdtempSync(join(temp, 'chara-test-'));
  try {
    for (const name of names) write(dir, name, files[name]);
    for (const name of ['fixture.cjs', 'test.cjs', 'regression.cjs']) {
      write(dir, name, fs.readFileSync(join(__dirname, 'test', name)));
    }
    const env = { ...process.env };
    if (browser) {
      const moduleDir = path.dirname(require.resolve('playwright-core/package.json'));
      env.NODE_PATH = path.dirname(moduleDir);
    }
    const run = (...args) => execFileSync(process.execPath, args, { cwd: dir, env, stdio: 'inherit' });
    run('test.cjs');
    run('regression.cjs', ...(browser ? ['--browser'] : []));
    if (!installed) {
      const target = join(dir, 'mock-install');
      const backup = join(dir, 'backup');
      fs.mkdirSync(target);
      write(target, 'ui.js', 'previous');
      write(target, 'backend.json', '{}');
      sync(dir, target, backup);
      sync(dir, target, backup);
      fs.appendFileSync(join(target, 'ui.js'), 'changed');
      assert.throws(() => rollback(backup, target), /drift/);
      fs.writeFileSync(join(target, 'ui.js'), files['ui.js']);
      rollback(backup, target);
      rollback(backup, target);
      assert.equal(read(target, 'ui.js').toString(), 'previous');
      assert.equal(read(target, 'backend.json').toString(), '{}');
      assert.equal(read(target, 'engine.js'), null);
      console.log('PASS sync, idempotence, drift protection and rollback');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const [action, ...args] = process.argv.slice(2);
if (action === 'test' && args.every(arg => arg === '--browser')) test(null, args.length > 0);
else if (action === 'verify' && args[0] && args.slice(1).every(arg => arg === '--browser'))
  test(args[0], args.length > 1);
else if (action === 'build' && args.length === 1) build(args[0]);
else if (action === 'diff' && args.length === 2) sync(directory(args[0]), directory(args[1]));
else if (action === 'sync' && args.length === 3) sync(directory(args[0]), directory(args[1]), args[2]);
else if (action === 'rollback' && args.length === 2) rollback(directory(args[0]), directory(args[1]));
else throw Error('See guarded/README.md for usage');
