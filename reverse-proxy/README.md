# 汇星桥 · Gemini 反代模板

内置网关默认直接请求 Gemini 官方地址 `https://generativelanguage.googleapis.com/v1beta`。
如果浏览器所在网络无法直连 Google，可以在**工作台 → 网络 → Gemini 上游地址**里填写一个反代地址。
反代只做一件事：把你的请求原样转发给 `generativelanguage.googleapis.com`。

本目录提供三种可直接使用的模板：

| 文件 | 适用场景 | 说明 |
|---|---|---|
| `cloudflare-worker.js` | 没有服务器 | Cloudflare 免费 Worker，自带 HTTPS，最省事 |
| `Caddyfile` | 有自己的域名和服务器 | Caddy 自动申请 HTTPS 证书 |
| `nginx.conf` | 已有 Nginx 和 HTTPS 证书 | 需要关闭 `proxy_buffering` 才能流式输出 |

## 反代必须满足三个条件

内置网关是在浏览器里直接 `fetch` 上游的，所以反代不是能转发就行：

1. **返回 CORS 响应头**：`Access-Control-Allow-Origin`、`Access-Control-Allow-Headers`（要允许 `Authorization`、`Content-Type`、`x-goog-api-key`），并正确响应 `OPTIONS` 预检。
2. **不缓冲流式响应**：模型回复是 SSE 流，反代开了缓冲会让文字一段一段卡到最后才出来（Nginx 用 `proxy_buffering off`，Caddy 用 `flush_interval -1`，Worker 直接返回上游 `body`）。
3. **使用 HTTPS**（当酒馆页面是 https 时）：浏览器会拦截 https 页面里的 http 请求（混合内容）。本机调试可用 http，但需要在「网络」页用 http 地址并在酒馆的 http 页面里使用。

## 部署与配置

1. 选择一种模板部署：
   - **Cloudflare Worker**：Cloudflare 控制台 → Workers & Pages → 创建 Worker → 粘贴 `cloudflare-worker.js` → 部署，得到一个 `https://<名字>.<账号>.workers.dev` 地址；如果 `workers.dev` 打不开，在 Worker 的 Settings → Domains & Routes 里绑定自己的域名。
   - **Caddy / Nginx**：把配置里的 `gemini.example.com` 换成解析到服务器的域名，重载配置。
2. 回到酒馆 → 魔法棒菜单 →「汇星桥」→ 工作台 → **网络**：
   - 在「Gemini 上游地址」填入反代根地址，例如 `https://gemini.example.com` 或 `https://hxq-gemini.xxx.workers.dev`
     （只填根地址即可：插件会自动补 `/v1beta`，请求路径为 `/v1beta/openai/chat/completions` 与 `/v1beta/models`）
   - 点「保存地址」→ 点「测试连接」，看到「上游地址可达」；也可以点「概览 → 测试对话」确认模型能正常回复。
3. 回到「概览」点「接入酒馆」，在酒馆模型下拉框里选任意 `ai-` 模型开始聊天。

## 安全提醒

- 反代会经手你的请求头（包括 `Authorization: Bearer <API Key>`），**请自己部署**，不要使用来路不明的公共反代。
- 模板只做透传，不记录请求；如你自行增加了日志，请不要打印 `Authorization` 请求头。
- 反代地址只保存在本机酒馆的扩展设置里。

## 常见问题

- **测试连接失败 / 浏览器控制台报 CORS**：反代没有返回 `Access-Control-Allow-Origin`，或 `OPTIONS` 预检没有返回对应允许头。对照模板检查。
- **能连上但对话没有回复 / 卡住**：反代缓冲了 SSE；检查 Nginx `proxy_buffering off`、Caddy `flush_interval -1`。
- **提示混合内容（Mixed Content）**：酒馆是 https 页面，反代也必须用 https。
- **本机已经开了系统代理 / VPN**：不需要反代，把「Gemini 上游地址」留空即可让内置网关直连官方地址。
