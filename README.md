# 汇星桥 · SillyTavern 扩展

在酒馆里直接运行 **汇星桥**：一个装在酒馆页面里的「内置网关」+ 一个全屏工作台 + 可调悬浮窗。
**不需要启动 APK**——只要酒馆页面开着，内置网关就在运行；它把 `ai-`（Gemini API 免费 Key）
渠道的多 Key 轮询、限额、冷却、流式透传统统放在浏览器里完成。

> **v3.0.2 变化**
> - 补齐 `ai-` 免费层模型目录：新增 `ai-gemini-3.7-flash`、`ai-gemini-3.5-flash`（与 App 的 ai- 渠道保持一致），
>   并修正 `gemini-3.5-flash` 的思考等级为 minimal / low / medium / high。
>
> **v3.0.1 变化**
> - **内置网关（无需 APK）**：扩展在页面内接管发往哨兵地址的请求，直接调用 Gemini API 免费层；
>   支持多 Key 轮询、RPM / TPM / RPD 限额、429 / 401 冷却、思考等级、流式 SSE 与调用记录。
> - **魔法棒菜单入口**：酒馆聊天输入框左下角的魔法棒菜单里出现「汇星桥」，点开就是工作台。
> - **工作台**：概览 / 密钥 / 模型 / 记录 / 网络 / 设置 六个标签页，对应 App 的主要操作。
> - **反代向导**：「网络」页内置 Cloudflare Worker / Caddy / Nginx 三种反代模板（可一键复制，模板文件在 `reverse-proxy/`），
>   并增加「软件版（APK）/ 内置网关 / 外部网关」能力对照表。
> - **悬浮窗**：页面右下角的状态悬浮窗，可拖动、可收起成悬浮球；「设置」里可开关、调大小、调透明度。
> - **外部网关（APK）模式保留**：需要 `pg-` / `ver-` / `rb-` 渠道时切回外部网关即可。

## 浏览器里能做什么、不能做什么

| 能力 | 内置网关（浏览器内） | 外部网关（汇星桥 App） |
|---|---|---|
| `ai-` Gemini API 免费 Key 渠道 | ✅ 完整支持（多 Key 轮询 / 限额 / 冷却 / 流式） | ✅ 支持 |
| `pg-` Playground 账号池 | ❌ 需要 WebView 签名与 Google 登录态 | ✅ 支持 |
| `ver-` Vertex Express | ❌ 浏览器无法完成授权与调用 | ✅ 支持 |
| `rb-` Robin（Gemini App OAuth） | ❌ 需要 Google OAuth 回环 | ✅ 支持 |
| 模型、记录、限流与冷却状态 | ✅ 工作台内 | ✅ App 或工作台（外部模式） |
| 网络访问 Google | ✅ 电脑的系统代理 / VPN，或自建反代（模板见「网络」页） | 由 App 内置代理 / 系统网络负责 |
| 「内置浏览器」打开 AI Studio 领 Key | ✅ 新窗口打开官方页面 + 读剪贴板（**不能**自动读取 Google 页面内容/Cookie） | App 内 WebView 可自动提取 |
| VPN / 代理订阅（Hysteria2、sing-box、Cloudflare 隧道等） | ❌ 浏览器沙箱做不到，这不是扩展的缺陷 | App 内提供 |

> 「网络代理」在扩展里对应的是：**内置网关的上游中转地址**（例如你自己部署的 Gemini 反代）
> 和 **外部网关地址**。协议级代理（VPN / 订阅）请继续在 App 或系统层面使用。
>
> **为什么扩展只有约 90 KB，APK 有 40 MB？** APK 的体积里约 **26.6 MB 是 sing-box 的 `libbox.so`**
> （VPN / 代理内核），约 **11.7 MB 是 Android 运行时与 Kotlin / Compose 等库**（`*.dex`），业务代码只占很小一部分。
> 浏览器扩展是纯文本脚本，本来就不需要这些；插件把 `ai-` 渠道的限额、轮询、冷却、流式与工作台完整地在页面里实现，
> 不包含浏览器无法加载的 VPN 内核和 Android 运行时，所以体积小，并不是「只有外壳」。
> 需要和软件版一样的全渠道与代理时，用「外部网关（APK）」模式，让 App 继续做网关本体。

## 兼容性

| 酒馆版本 | 运行模式 | 接入方式 |
|---|---|---|
| **1.20.0 及以上**（有 Custom Providers API v1） | 原生 Provider | Chat Completion Source 里直接出现「汇星桥」，内置模式**不需要填写 API Key** |
| 更早版本（支持扩展 hooks） | 兼容模式 | 工作台一键写入内置的 Custom (OpenAI-compatible) 连接，其余功能齐全 |

两种模式都支持：内置网关 / 外部网关切换、模型目录、思考等级后缀、调用记录、悬浮窗。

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
# 或所有用户（需要管理员）
SillyTavern/public/scripts/extensions/third-party/huixingqiao-sillytavern/
```

刷新酒馆页面即可，不需要重启。

### 从 v2.x / v1.x 升级

在 **Extensions → Manage Extensions** 点「汇星桥」的更新按钮（或删除后重新安装），然后 `Ctrl + F5` 强刷。
升级会保留原来的网关地址、默认模型与思考等级；v3 默认使用「内置网关」模式，需要外部 App 的话在
工作台「概览 → 网关模式」里切到「外部网关（APK）」。

## 使用

### 1. 打开工作台

酒馆聊天输入框左下角有一个**魔法棒**按钮（扩展菜单），点开后能看到 **汇星桥**（带状态圆点）。
点击它打开全屏工作台；也可以从 顶栏 **Extensions → 汇星桥** 抽屉里的「打开工作台」按钮，
或页面右下角悬浮窗的「工作台」按钮进入。

工作台六个标签页：

| 标签 | 功能 |
|---|---|
| **概览** | 网关状态、模式切换（内置 / 外部）、启动 / 停止、测试对话、一键接入酒馆；今日请求 / 成功率 / Token / 可用 Key；四个渠道说明；最近 5 条调用 |
| **密钥** | 添加 Gemini API 免费 Key（多行粘贴 / 从剪贴板读取 / 打开 AI Studio 领 Key 窗口）；每个 Key 的启用开关、测试、重命名、删除；展开可看各模型的 RPM / TPM / 今日剩余与冷却；批量验证 |
| **模型** | 内置网关的 `ai-` 模型目录与免费层限额，一键设为默认模型；外部模式下显示外部网关返回的全渠道模型 |
| **记录** | 调用记录（最多保留 200 条）：状态、模型、Key、HTTP 状态、耗时、tokens、错误、尝试过的 Key、请求/响应预览；可按成功/失败筛选、清空 |
| **网络** | 内置网关的上游地址（Gemini 官方或你的反代，自动规整到 `/v1beta`）与「测试连接」；**反代向导**（Worker / Caddy / Nginx 模板一键复制）；外部网关地址与临时 API Key 的探测（走酒馆服务端，避开跨域 / 混合内容）；软件版 / 内置网关 / 外部网关能力对照表 |
| **设置** | 接入状态与「接入酒馆 / 打开酒馆 API 连接」；思考等级；**悬浮窗开关、大小（220–460px）、透明度（30%–100%）、收起 / 展开、重置位置**；诊断信息（不含 Key） |

### 2. 用内置网关开始聊天（不需要 APK）

1. 打开工作台 → **密钥** → 点「**内置浏览器领取 Key**」：浏览器会弹出一个 AI Studio 窗口
   （`https://aistudio.google.com/app/apikey`），登录 Google 账号创建免费 Key 并复制。
   回到工作台点「**从剪贴板读取**」或直接粘贴，点「**添加 Key**」。
2. 打开工作台 → **概览** → 点「**接入酒馆**」：酒馆会切到 Chat Completion → 汇星桥，
   连接地址自动写成内置网关的哨兵地址 `http://huixingqiao.local/v1`（不会真的访问这个域名，请求由扩展在页面内接管）。
3. 在酒馆模型下拉框里选择任意 `ai-` 模型即可聊天。内置模式下酒馆的 API Key 输入框**留空**。

> 只要酒馆页面开着，内置网关就在运行，不需要任何后台服务；关闭酒馆页面网关即停止。
> 想要手动停用，在「概览」点「停止网关」即可（悬浮窗也会变灰）。

### 3. 悬浮窗

默认在页面右下角显示，包含：网关状态、今日请求、成功率、可用 Key、当前模型、工作台 / 启停按钮。

- 按住标题栏可拖动；点「−」收起为悬浮球，点悬浮球展开；点右侧按钮打开工作台。
- 在工作台 **设置 → 悬浮窗** 里可以：
  - 勾选 / 取消「**显示悬浮窗**」（开关）；
  - 拖动「**大小**」滑块调整宽度（220–460px）；
  - 拖动「**透明度**」滑块调整不透明度（30%–100%）；
  - 「收起为悬浮球 / 展开悬浮窗」、「重置位置」。
- 这些设置保存在酒馆本机设置里，刷新后仍然生效。

### 4. 思考等级

在「设置」或 Provider 插槽里选择 默认 / minimal / low / medium / high / xhigh。
扩展只在发给汇星桥的请求里、于模型 ID 末尾追加对应后缀（如 `ai-gemini-3-flash-preview-high`），
内置网关会把它转成 OpenAI 兼容接口的 `reasoning_effort`；旧模型不认识时自动去掉并重试一次。

### 5. 外部网关（APK）模式

需要 `pg-` / `ver-` / `rb-` 渠道时：

1. 在手机上打开汇星桥 App，启动本地服务，复制概览页的 **本地 API Key**。
2. 工作台 → **概览** → 网关模式切到「**外部网关（APK）**」。
3. 工作台 → **网络** → 「外部网关地址」填 `http://127.0.0.1:18080/v1`（跨设备先在 App 打开「局域网访问」并改用 App 显示的局域网 IP），可点「探测外部网关」验证。
4. 点「**接入酒馆**」，然后到酒馆 API 连接页的 API Key 框粘贴本地 API Key 并 Connect。

### 6. 怎么反代（无法直连 Google 时）

如果电脑没开系统代理，内置网关访问 `https://generativelanguage.googleapis.com` 失败，就需要一个反代（上游中转）。
反代只是把请求转发给官方地址，但因为是浏览器直接发起的请求，必须满足：**返回 CORS 跨域响应头**、
**不缓冲 SSE 流式输出**、酒馆是 https 时反代也要是 **https**。

工作台 **网络** 页里有三种模板，点标题展开后点「复制」：

| 模板 | 适用 | 关键点 |
|---|---|---|
| Cloudflare Worker | 没有服务器，免费、自带 HTTPS | 部署后得到 `https://xxx.workers.dev`（被墙就绑定自己的域名） |
| Caddy | 有域名和服务器 | 自动申请 HTTPS 证书，`flush_interval -1` 关闭缓冲 |
| Nginx | 已有 HTTPS 证书 | `proxy_buffering off`；`OPTIONS` 预检返回 CORS 头 |

步骤：复制模板部署 → 把反代根地址（如 `https://gemini.example.com` 或 `https://hxq-gemini.xxx.workers.dev`）
填到「网络 → Gemini 上游地址」→「保存地址」→「测试连接」显示「上游地址可达」→ 回「概览」点「接入酒馆」。
模板源文件也在扩展仓库的 `reverse-proxy/` 目录（`cloudflare-worker.js`、`Caddyfile`、`nginx.conf`、`README.md`）。

> 安全提醒：反代会经手你的 API Key（`Authorization` 请求头），**请自己部署**，不要用来源不明的公共反代。
> 本机已经开系统代理 / VPN 且浏览器能打开 Google 时，不需要反代，上游地址留空即可。

### 7. 模型前缀含义

| 前缀 | 渠道 | 内置网关 | 外部网关 |
|---|---|---|---|
| `ai-` | Gemini API 免费 Key（AI Studio，`AIza` 开头） | ✅ | ✅ |
| `pg-` | Playground 账号池 | ❌ | ✅ |
| `ver-` | Vertex Express（`AQ.` Key） | ❌ | ✅ |
| `rb-` | Robin（Gemini App OAuth） | ❌ | ✅ |

免费层限额（与 App 一致，按 Key × 模型独立计算，太平洋时间零点重置）：

- Flash 系列：5 次/分钟 · 25 万 token/分钟 · 20 次/天
- Flash-Lite 系列：15 次/分钟 · 25 万 token/分钟 · 500 次/天

内置网关的切换策略：多 Key 轮询 → 本地限额触顶跳过 → 429 指数冷却并降额 → 401/403 Key 冷却 5 分钟 →
5xx / 网络错误短暂冷却并切换下一个 Key → 连续 8 次成功后逐步恢复额度。

### 不生效的参数

网关只读取 `temperature` / `top_p` / `max_tokens` / `stop` / `tools` / `response_format`。
以下参数扩展会从界面隐藏并从请求体剔除（兼容模式下写入 Custom 的「排除请求体」）：
`top_a`、`min_p`、`repetition_penalty`、`frequency_penalty`、`presence_penalty`、`seed`、`n`、
`logit_bias`、`reasoning_effort`、`verbosity`、联网搜索、图片相关开关。

## 安全说明

- 你添加的 Gemini API Key 只保存在**本机酒馆的扩展设置**（`extensionSettings.huixingqiao`）里，
  不会上传到任何服务器；扩展没有遥测、统计或第三方请求。
- 调用记录只保存在**本机浏览器 localStorage**，最多 200 条，可在「记录」里清空。
- 诊断信息只包含 Key 的掩码（前 6 后 4 位 + `••••••`），**不包含 Key 明文**。
- 扩展只会请求：Gemini API（或你在「网络」里填写的上游地址）、酒馆自身的 `/api/backends/chat-completions/*`、
  以及你在「网络」里填写的外部网关地址。AI Studio 页面只在点击「内置浏览器领取 Key」时由浏览器新窗口打开。
- 内置网关的哨兵地址 `http://huixingqiao.local/v1` 不会产生真实网络请求。
- 外部网关模式下，酒馆页面是 **HTTPS** 而网关是 `http://` 时，浏览器会拦截混合内容；
  扩展会提示你改用 `http://` 访问酒馆（本机 / 局域网）。

## 排查与常见问题

| 现象 | 原因与处理 |
|---|---|
| 魔法棒菜单里没有「汇星桥」 | 确认扩展已启用并 `Ctrl + F5` 强刷；扩展会在页面加载后 15 秒内自动重试挂载菜单项。也可从顶栏 Extensions → 汇星桥 抽屉里「打开工作台」 |
| 选了 `ai-` 模型发消息提示「尚未添加 Key」 | 工作台 → 密钥 → 添加 Gemini API 免费 Key |
| 提示「内置网关已停止」 | 工作台 → 概览 → 点「启动网关」，或检查悬浮窗状态 |
| 提示「仅支持 ai- 渠道」 | `pg-` / `ver-` / `rb-` 需要外部网关（APK）：概览里切到「外部网关（APK）」并接入 App |
| 模型下拉框是空的 | 打开工作台点「测试对话」验证连通；确认已点「接入酒馆」；再确认酒馆 Chat Completion Source 是「汇星桥」 |
| 一直 429 / 频繁冷却 | 免费层限额较小：多添加几个 Key，或等冷却结束（密钥页能看到每个模型剩余次数与冷却倒计时） |
| 上游连不上 / 浏览器报 CORS | 检查电脑是否能访问 Google；不能的话在「网络」里用反代模板搭一个反代并填到「Gemini 上游地址」；自建反代要带 `Access-Control-Allow-Origin` 等跨域头，流式卡住检查是否关闭了缓冲 |
| 弹窗被浏览器拦截（领取 Key） | 允许本站弹出窗口，或手动打开 `https://aistudio.google.com/app/apikey` |
| 读剪贴板失败 | 浏览器未授权剪贴板；直接手动粘贴 Key 即可 |
| 外部模式探测失败（跨域 / 混合内容） | 用 `http://` 打开酒馆；跨设备在 App 开启「局域网访问」；用工作台「网络」里的探测按钮（走酒馆服务端） |
| 旧版酒馆提示兼容模式 | 正常现象：没有 Custom Providers API 时自动使用内置 Custom 连接，功能一致 |
| 扩展列表里「汇星桥」灰色不可用 | 更新到 v3.0.2 后 `Ctrl + F5` 强刷；仍不行请提供工作台 → 设置 → 诊断信息 |

## 文件结构

```
manifest.json       扩展清单（无强制版本门槛，版本 3.0.2）
index.js            入口：生命周期、控制器、状态快照、魔法棒入口、悬浮窗/工作台挂载
lib/
  config.js         常量、ai- 模型目录与限额、地址规整、Key 解析、思考后缀等纯函数
  store.js          扩展设置（extensionSettings）与调用记录（localStorage）读写
  engine.js         内置网关引擎：多 Key 轮询、RPM/TPM/RPD 限额、冷却、流式 SSE、fetch 拦截
  native.js         原生 Custom Provider 注册与定义（内置 → 哨兵地址 / 外部 → App 地址）
  st-bridge.js      酒馆设置、DOM 输入、Provider 选择与官方 API 桥接
  st-proxy.js       外部网关探测与测试对话（经酒馆服务端转发）
  gateway.js        外部网关 HTTP 客户端（备用探测实现）
  ui.js             顶栏 Extensions 抽屉与 Provider 卡片插槽
  workbench.js      全屏工作台（概览 / 密钥 / 模型 / 记录 / 网络 / 设置）
  floating.js       页面悬浮窗（拖动、收起悬浮球、开关 / 大小 / 透明度）
  dom.js            DOM 小工具与内置 Logo
style.css           抽屉、工作台、悬浮窗、魔法棒入口样式（适配酒馆亮/暗主题变量）
reverse-proxy/      自建反代模板：cloudflare-worker.js / Caddyfile / nginx.conf / README.md
README.md           本文件
```

## 仓库

- 汇星桥 App 与主仓库：<https://github.com/120221393-dot/huixingqiao>
- 酒馆扩展仓库：<https://github.com/120221393-dot/huixingqiao-sillytavern>
