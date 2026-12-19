# CharaTrans

该目录是受 Git 跟踪的 CharaTrans 源码。私有配置、卡片、测试产物和备份请放在仓库外。

将英文 PNG / JSON 角色卡或世界书译为简体中文。保留上游 [MIT 许可](../LICENSE) 和原版 [index.html](../index.html)。原版有独立的联网功能。要使用本机推理，请通过下面的 Node 服务打开 CharaTrans。

## 独立运行

使用 Node.js 22.15 或更新的 22.x、24.x 版本，从仓库根目录运行。构建和基础测试仅用 Node 内置模块。示例中的输出、安装和备份目录均在仓库外，父目录须已存在。

```sh
node local/tool.cjs test
node local/tool.cjs build ../chara-bundle
```

新建独立安装时，可直接把构建目录当作安装目录。将 [backend.example.json](backend.example.json) 复制为该目录的 `backend.json`，填入本机推理服务端口，保存为 UTF-8。已有安装请按下节同步，保留原配置。应用不提供模型管理，也不调用模型启停接口。先确认后端已加载所需模型，并了解后端的日志、自动加载与联网行为。

```sh
cd ../chara-bundle
node server.cjs
```

打开 <http://127.0.0.1:18083/>。服务只监听该回环地址，空闲约 15 分钟自动退出。使用 Ctrl+C 可停止自己启动的翻译服务。兼容从安装目录执行 `node "server.cjs" --guarded-chara` 的外部入口。服务启动时读取配置和页面脚本，更新后在下次启动生效。

| 配置 | 说明 |
| --- | --- |
| `backend` | `llama.cpp` 从 `/props` 读取运行时每槽窗口，可使用 grammar / JSON schema。`strata` 从模型清单读取窗口和输出限制。`openai`、`caldera` 使用兼容接口和手动窗口。 |
| `port` | 1 至 65535 的整数，不能用翻译器端口 18083。固定连接 127.0.0.1，无自定义 URL、重定向或密钥选项。 |
| `model` | 可选。模型不唯一时填写 `/v1/models` 中已加载模型的精确 ID。只有清单时请自行确认模型运行状态。 |
| `context` | 无可靠报告时必须填写每槽实际可用词元数，不能拿训练窗口代替。 |

只有 `/v1/models`、llama.cpp 的 `/props` 和 `/v1/chat/completions` 用于后端通信。页面要求同源，后端异常、窗口不足或模型变化会阻止导出未完成内容。原文件在浏览器中解析，待译片段会随提示发送到本机推理服务。回环限制无法保证后端自身不外发或不留日志。

## 翻译与恢复

- 选择不超过 64 MiB 的文件。支持 V2、V3 和同时含 chara / ccv3 文本块的 PNG。选中字段包括开场白、描述、性格、情景、示例和世界书。普通触发词保留原词并追加译词，正则触发词跳过。
- 宏、代码等识别为受保护片段后会原样保留。数字组、片段数量、PNG 校验和与导出回读等检查无法保证语义正确或识别所有自定义格式。请保留原件，复核后再使用。
- 可在一批完成后暂停。浏览器本地存储中的断点包含译文和模型标识。用同一浏览器、同一来源、原文件和相同选项重新打开。恢复前确认模型一致，旧版断点需要手动确认。避免多个页面同时编辑。清除按钮会删除该来源下本工具的全部新旧断点。

## 回归、同步与回滚

浏览器套件可选。需已安装 Chrome 或设置 `CHROME_BIN` 指向 Chromium 可执行文件，也可用 `CHROME_CHANNEL` 指定 Playwright 支持的通道。将 `playwright-core`（例如 1.55.0）安装在库外，令环境变量 `NODE_PATH` 指向其所在的 node_modules。浏览器测试使用新建临时配置、随机回环端口与合成数据，阻止页面请求其他来源。测试和 verify 均不读取安装配置、不连接真实模型。

```sh
node local/tool.cjs test --browser
node local/tool.cjs build ../chara-next
node local/tool.cjs diff ../chara-next ../chara-install
node local/tool.cjs sync ../chara-next ../chara-install ../chara-backup
node local/tool.cjs verify ../chara-install --browser
```

- 测试在临时目录组装源码并验证保护、暂停恢复、错误与后端适配。构建要求全新目录，输出运行文件和许可。verify 仅从安装取运行文件到临时目录执行同一组翻译测试。省略 `--browser` 可跳过界面套件。
- diff 和 sync 会先验证构建内容与当前源码一致。只管理 `server.cjs`、`backend.cjs`、`engine.js`、`guard.js`、`ui.js`、`local.html`，不更改配置、浏览器存储和其他文件。使用相互独立且可信的目录。更新期间避免其他进程写入或重新启动服务。
- 无变化时不写入。有差异时先将受影响的原文件和变更清单保存到新的备份目录，再逐文件替换和校验，失败时尝试恢复。整个目录的更新不具备事务性。中断后可执行以下命令，回滚会拒绝覆盖同步后被另行修改的文件。

```sh
node local/tool.cjs rollback ../chara-backup ../chara-install
```

## 维护上游

上游基准为 [Lainholic/chara-trans](https://github.com/Lainholic/chara-trans) 的 `ad8bed5c1c851248336ce732ecee946df6de1497`。通过 `git fetch upstream`、`git diff HEAD upstream/main -- index.html` 检查变化。构建按哈希锁定 HTML，并从审阅过的行段提取提示、世界书与 PNG 函数。升级上游时需复核行段和接口、更新摘要及页面标识，再跑完整回归。请勿提交安装文件、配置、备份、测试产物或真实数据。
