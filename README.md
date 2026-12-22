# 汇星桥 · SillyTavern 扩展

在酒馆里接入 **汇星桥**（Android 本地 Gemini 多渠道网关）：把 `pg-` / `ver-` / `rb-` / `ai-`
四类渠道的模型统一到 Chat Completion，并在「扩展」面板里提供一套完整的管理台。

> **v2.0.0 变化**：去掉了会拦住旧版酒馆的版本门槛，旧版自动进入兼容模式；新增管理面板、
> 模型目录、测试对话、诊断信息等功能。找不到「汇星桥」或不能启用时见下方[排查](#排查与常见问题)。

## 兼容性

| 酒馆版本 | 运行模式 | 接入方式 |
|---|---|---|
| **1.20.0 及以上** | 原生 Provider | 在 Chat Completion Source 里直接出现「汇星桥」（Custom Providers 分组） |
| 更早版本（支持扩展 hooks） | 兼容模式 | 管理面板一键写入内置的 Custom (OpenAI-compatible) 连接，其余功能齐全 |

两种模式都支持：模型自动发现、Bearer API Key、思考等级后缀、参数过滤、管理面板。

## 安装

### 方式 A：酒馆内一键安装（推荐）

1. 打开 SillyTavern → 顶栏 **Extensions**（积木图标）→ **Install Extension**。
2. 粘贴仓库地址并确认：

   ```
   https://github.com/120221393-dot/huixingqiao-sillytavern
   ```

3. 分支留空（默认 `main`）；多用户场景选择「仅为我安装」或「为所有用户安装」。
4. 安装完成刷新页面（`Ctrl + F5`），在 **Extensions → Manage Extensions** 确认「汇星桥」已启用。

> 安装扩展依赖本机 **git**。如果提示找不到 git，请先安装 git 再重试。

### 方式 B：手动放目录

把本仓库**全部文件与 `lib/` 目录**放进酒馆扩展目录（只复制 `index.js` 会缺少模块）：

```
# 仅当前用户
SillyTavern/data/<你的用户名>/extensions/huixingqiao-sillytavern/
# 或所有用户（需管理员）
SillyTavern/public/scripts/extensions/third-party/huixingqiao-sillytavern/
```

刷新酒馆页面即可，不需要重启。

### 从 v1.0.x 升级

旧版 manifest 写死了 `minimum_client_version: 1.20.0`，旧版酒馆会把它显示成无法启用的「无效插件」。
v2.0.0 已移除该限制。在 **Extensions → Manage Extensions** 点「汇星桥」的更新按钮（或删除后重新安装），
然后 `Ctrl + F5` 强刷页面；成功后能看到汇星桥的管理面板。

## 使用

### 1. 启动汇星桥

手机上打开汇星桥 App，启动本地服务，在概览页复制 **本地 API Key**。本机使用填
`http://127.0.0.1:18080/v1`；手机与电脑不在同一台设备时，先在 App 打开「局域网访问」，再填 App
显示的局域网地址（形如 `http://192.168.1.5:18080/v1`）。

### 2. 接入酒馆

**原生模式（酒馆 1.20+）**

- 顶栏 **Extensions** → 找到「汇星桥」抽屉，点「**一键选中「汇星桥」**」；或直接打开 **API 连接**
  → Chat Completion → **Chat Completion Source** → 选「汇星桥」。
- 在 **API Key** 框粘贴本地 API Key（连接卡片里也可能让你从已保存的密钥中选择一个），点 **Connect**。
- 连接成功后，在模型下拉框选择模型即可开始对话。

**兼容模式（更早版本）**

- 打开「汇星桥」抽屉 → 点「**一键写入 Custom 连接**」，扩展会自动切到
  Chat Completion → Custom (OpenAI-compatible)，并填好网关地址、参数过滤与默认模型。
- 在弹出的 API 连接页把本地 API Key 粘贴到 **Custom API Key**，点 **Connect**。
- 连接成功后，在模型下拉框选择模型。

### 3. 管理面板

顶栏 **Extensions**（积木图标）里可以看到「汇星桥」抽屉，所有功能都在这里：

| 区块 | 功能 |
|---|---|
| **网关地址** | 校验并保存地址（自动补 `http://` 与 `/v1`，去掉 `/chat/completions`、`/v1beta`、`/models`）；拒绝账号密码、查询串等不安全地址 |
| **接入酒馆** | 显示当前模式与是否已选中/已写入；一键选中原生 Provider 或写入 Custom 连接；一键跳到 API 连接面板 |
| **密钥与模型** | 粘贴本地 API Key 做页面内检测（**不保存**）：验证密钥、拉取模型并显示延迟；支持显示/隐藏、清除 |
| **模型目录** | 按渠道分组展示全部模型（`ai-` / `pg-` / `ver-` / `rb-`），支持搜索；点击任意模型设为默认模型，并立即同步到当前连接与原生 Provider 默认值 |
| **思考等级** | 默认 / minimal / low / medium / high / xhigh；请求时在模型 ID 后追加对应后缀，仅对汇星桥的请求生效，不干扰其他 Provider |
| **测试对话** | 用面板里填写的临时密钥，向默认模型发送一条短消息，显示回复、耗时、HTTP 状态与 token 用量，验证整条链路 |
| **诊断信息** | 当前模式、原生 API 版本、注册 ID、连接状态、探测结果、页面协议等（**不含密钥**），可一键复制用于反馈 |

模型前缀含义：

| 前缀 | 渠道 |
|---|---|
| `pg-` | Playground 账号池 |
| `ver-` | Vertex Express（`AQ.` Key） |
| `rb-` | Robin（Gemini App OAuth） |
| `ai-` | Gemini API 免费 Key（`AIza` Key） |

### 不生效的参数

网关只读取 `temperature` / `top_p` / `top_k` / `max_tokens` / `stop` / `tools` / `response_format`。
以下参数扩展会从界面隐藏并从请求体剔除（兼容模式下写入 Custom 的「排除请求体」），避免调了没反应：
`top_a`、`min_p`、`repetition_penalty`、`frequency_penalty`、`presence_penalty`、`seed`、`n`、
`logit_bias`、`reasoning_effort`、`verbosity`、联网搜索、图片相关开关。

## 安全说明

- 扩展代码**不保存**你在管理面板里输入的检测密钥：它只存在于当前页面的内存变量中，刷新即清空，
  也不会进入聊天记录或诊断信息。
- 正式聊天使用的 API Key 交给酒馆自己的密钥库管理；扩展只读取连接状态，不读取密钥内容。
- 扩展只向你在「网关地址」里填写的地址发请求，没有任何遥测、统计或第三方请求。
- 酒馆页面是 **HTTPS** 时，浏览器会拦截对 `http://` 网关的请求。请用 `http://` 访问酒馆（本机/局域网），
  或在诊断里确认 `mixedContentRisk` 为 `false`。

## 排查与常见问题

| 现象 | 原因与处理 |
|---|---|
| 扩展列表里「汇星桥」是灰色、点不开 | 旧版 v1.0.x 的版本限制所致。更新到 v2.0.0：Extensions → Manage → 更新，或删除扩展目录后重装，再 `Ctrl + F5` 强刷 |
| 看不到「汇星桥」抽屉 | 确认扩展已启用；抽屉在顶栏 **Extensions**（积木图标）的设置列里；也可以从 Provider 卡片的「管理面板」按钮打开 |
| 酒馆 1.20+ 却提示兼容模式 | 打开面板的「诊断信息」看 `native.error`；若注册失败，重启/刷新酒馆后重试，仍失败请带诊断信息反馈 |
| 检测提示「无法连接或请求被浏览器拦截」 | App 没启动、地址/端口不对、跨设备未开「局域网访问」，或酒馆是 HTTPS 页面 |
| HTTP 401 `Invalid API key` | Key 复制错了，或 App 里重新生成过 Key；重新复制到面板验证 |
| HTTP 403 `Only loopback connections are allowed` | 跨设备访问但没开「局域网访问」 |
| HTTP 403 `Host is not allowed` | 地址用了不被允许的主机名，换成 App 显示的局域网 IP |
| 原生模式「一键选中」失败 | 面板会给出提示；也可以手动打开 API 连接 → Chat Completion Source → 选「汇星桥」 |
| 选了 `ai-` 模型报 503 | Gemini API 免费 Key 渠道没配 Key |
| 一直 429 | 触发了上游限流；网关会自动切下一个 Key/账号，也可在 App 里看各渠道冷却状态 |
| 测试对话报 `Unknown model` | 当前模型不支持该思考等级后缀，把「思考等级」改回默认 |

## 文件结构

```
manifest.json       扩展清单（无强制版本门槛）
index.js            入口：原生 Provider / 兼容模式切换、状态与操作
lib/
  config.js         常量、地址规整、模型分组、思考后缀等纯函数
  gateway.js        网关探测、模型拉取、测试对话 HTTP 客户端
  native.js         原生 Custom Provider 注册与定义
  st-bridge.js      酒馆设置、DOM 输入、官方 Provider API 桥接
  ui.js             管理面板与 Provider 卡片插槽渲染
style.css           面板样式（适配酒馆亮/暗主题变量）
README.md           本文件
```
