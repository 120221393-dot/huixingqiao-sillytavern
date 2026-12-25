/**
 * 汇星桥 SillyTavern 扩展 · 常量、默认值与纯函数工具
 *
 * 这个模块不触碰 DOM，也不读写酒馆状态，方便单独测试。
 */

export const VERSION = '3.3.4';

/** 在 Custom Providers API 中登记的子 Provider ID（稳定，不要改）。 */
export const PROVIDER_ID = 'huixingqiao';

/** 在酒馆 extension_settings 中保存本扩展设置的键名。 */
export const SETTINGS_KEY = 'huixingqiao';

/** 外部网关（汇星桥 App）默认地址。 */
export const DEFAULT_BASE_URL = 'http://127.0.0.1:18080/v1';

/**
 * 内置网关在酒馆连接里的「哨兵地址」：
 * 请求会由扩展在页面内拦截并交给内置引擎，不会真的访问这个域名。
 */
export const INTERNAL_BASE_URL = 'http://huixingqiao.local/v1';
export const INTERNAL_HOST = 'huixingqiao.local';

/** Gemini API 官方根地址（v1beta；内置引擎使用其 OpenAI 兼容端点 /openai/chat/completions）。 */
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Vertex Express 渠道（ver-）上游地址：4.x 优先 eu.rep，其次 us.rep；其他模型走 global。 */
export const VERTEX_GLOBAL_BASE = 'https://aiplatform.googleapis.com/v1';
export const VERTEX_US_REP_BASE = 'https://aiplatform.us.rep.googleapis.com/v1';
export const VERTEX_EU_REP_BASE = 'https://aiplatform.eu.rep.googleapis.com/v1';

/** 内置浏览器窗口打开的官方领 Key 页面。 */
export const AISTUDIO_KEY_URL = 'https://aistudio.google.com/app/apikey';

/** 内置浏览器的快捷入口（登录 / 领 Key / 文档）。 */
export const BROWSER_QUICK_LINKS = Object.freeze([
    { id: 'aistudio', label: 'AI Studio 领 Key', url: AISTUDIO_KEY_URL },
    { id: 'google-account', label: 'Google 账号登录', url: 'https://accounts.google.com/' },
    { id: 'gcloud', label: 'Google Cloud 控制台', url: 'https://console.cloud.google.com/' },
    { id: 'gemini-docs', label: 'Gemini API 文档', url: 'https://ai.google.dev/gemini-api/docs' },
]);

/**
 * 浏览器 <iframe> 能否直接内嵌该地址。
 * Google 登录 / AI Studio / Cloud 控制台都返回 X-Frame-Options / frame-ancestors 拒绝内嵌，
 * 只能改用独立窗口打开（窗口内仍是官方页面）。
 */
const FRAME_BLOCKED_SUFFIXES = ['google.com', 'googleapis.com', 'googleusercontent.com', 'gstatic.com', 'withgoogle.com'];

export function isFrameBlockedUrl(raw) {
    try {
        const url = new URL(String(raw ?? '').trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
        const host = url.hostname.toLowerCase();
        return FRAME_BLOCKED_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
    } catch {
        return true;
    }
}

/** 从剪贴板 / 任意文本中提取 Gemini API Key（AIza 开头），去重并保持顺序。 */
export function extractApiKeysFromText(text) {
    const raw = String(text ?? '');
    const matches = raw.match(/AIza[0-9A-Za-z_-]{10,}/g) || [];
    const seen = new Set();
    const keys = [];
    for (const item of matches) {
        if (item.length > 256 || seen.has(item)) continue;
        seen.add(item);
        keys.push(item);
    }
    return keys;
}

/** 从剪贴板 / 任意文本中提取 Vertex Express Key（AQ. 开头），去重并保持顺序。 */
export function extractVertexKeysFromText(text) {
    const raw = String(text ?? '');
    const matches = raw.match(/AQ\.[0-9A-Za-z_-]{10,}/g) || [];
    const seen = new Set();
    const keys = [];
    for (const item of matches) {
        if (item.length > 256 || seen.has(item)) continue;
        seen.add(item);
        keys.push(item);
    }
    return keys;
}

/** 是否为 Vertex Express Key（AQ. 开头）。 */
export function isVertexKey(raw) {
    return /^AQ\./.test(cleanKey(raw));
}

/** 生成安静弹窗的窗口特性：接近手机竖屏的应用页面尺寸。 */
export function popupWindowFeatures(screenLike) {
    const width = 520;
    const height = 860;
    try {
        const screen = screenLike || globalThis.screen;
        const availW = Number(screen?.availWidth) || 0;
        const availH = Number(screen?.availHeight) || 0;
        const left = Math.max(0, Math.round((availW - width) / 2));
        const top = Math.max(0, Math.round((availH - height) / 2));
        return `popup=yes,width=${width},height=${height},left=${left},top=${top},noopener=no`;
    } catch {
        return `popup=yes,width=${width},height=${height},noopener=no`;
    }
}

/**
 * 自建 Gemini 反代模板（内置网关的「Gemini 上游地址」使用）。
 * 反代必须做两件浏览器直连必需的事：返回 CORS 跨域响应头、不要缓冲 SSE 流。
 * 路径原样透传到 https://generativelanguage.googleapis.com 即可。
 */
export const REVERSE_PROXY_TEMPLATES = Object.freeze([
    {
        id: 'worker',
        title: 'Cloudflare Worker（推荐，免费、自带 HTTPS）',
        summary: 'Cloudflare 控制台 → Workers & Pages → 创建 Worker → 粘贴代码并部署，把得到的 https://xxx.workers.dev 填到上面的「Gemini 上游地址」。workers.dev 若打不开，可在 Worker 里绑定自己的域名。',
        code: `const UPSTREAM = 'https://generativelanguage.googleapis.com';

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-goog-api-key, Accept',
    'Access-Control-Max-Age': '86400',
};

export default {
    async fetch(request) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS });
        }
        const url = new URL(request.url);
        const target = UPSTREAM + url.pathname + url.search;
        const headers = new Headers(request.headers);
        headers.delete('host');
        headers.delete('origin');
        headers.delete('referer');
        const upstream = await fetch(target, {
            method: request.method,
            headers,
            body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
            redirect: 'manual',
        });
        const out = new Headers(upstream.headers);
        out.delete('content-encoding');
        out.delete('content-length');
        for (const key of Object.keys(CORS)) out.set(key, CORS[key]);
        return new Response(upstream.body, { status: upstream.status, headers: out });
    },
};`,
    },
    {
        id: 'caddy',
        title: 'Caddy（自己的服务器，自动申请 HTTPS 证书）',
        summary: '把 gemini.example.com 换成你的域名并解析到服务器，保存为 /etc/caddy/Caddyfile 后执行 systemctl reload caddy。',
        code: `gemini.example.com {
    @options method OPTIONS
    route @options {
        header Access-Control-Allow-Origin *
        header Access-Control-Allow-Methods "GET, POST, OPTIONS"
        header Access-Control-Allow-Headers "Authorization, Content-Type, x-goog-api-key, Accept"
        header Access-Control-Max-Age 86400
        respond 204
    }
    reverse_proxy https://generativelanguage.googleapis.com {
        header_up Host generativelanguage.googleapis.com
        flush_interval -1
    }
    header Access-Control-Allow-Origin *
    header Access-Control-Allow-Methods "GET, POST, OPTIONS"
    header Access-Control-Allow-Headers "Authorization, Content-Type, x-goog-api-key, Accept"
}`,
    },
    {
        id: 'nginx',
        title: 'Nginx（已有域名和 HTTPS 证书）',
        summary: '需要 HTTPS：酒馆是 https 页面时浏览器会拦截 http 请求。proxy_buffering off 不能少，否则流式输出会卡住。',
        code: `server {
    listen 443 ssl http2;
    server_name gemini.example.com;

    ssl_certificate     /etc/letsencrypt/live/gemini.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/gemini.example.com/privkey.pem;

    location / {
        if ($request_method = OPTIONS) {
            add_header Access-Control-Allow-Origin '*';
            add_header Access-Control-Allow-Methods 'GET, POST, OPTIONS';
            add_header Access-Control-Allow-Headers 'Authorization, Content-Type, x-goog-api-key, Accept';
            add_header Access-Control-Max-Age 86400;
            return 204;
        }

        proxy_pass https://generativelanguage.googleapis.com;
        proxy_ssl_server_name on;
        proxy_http_version 1.1;
        proxy_set_header Host generativelanguage.googleapis.com;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 300s;

        add_header Access-Control-Allow-Origin '*' always;
        add_header Access-Control-Allow-Methods 'GET, POST, OPTIONS' always;
        add_header Access-Control-Allow-Headers 'Authorization, Content-Type, x-goog-api-key, Accept' always;
    }
}`,
    },
]);

export const MAIN_REPO_URL = 'https://github.com/120221393-dot/huixingqiao';
export const EXTENSION_REPO_URL = 'https://github.com/120221393-dot/huixingqiao-sillytavern';

/** 调用记录保存在浏览器 localStorage 的键名与条数上限。 */
export const RECORDS_STORAGE_KEY = 'huixingqiao.records.v1';
export const RECORDS_LIMIT = 200;

/** 网关模式：内置（浏览器内路由）或外部（汇星桥 App 本地服务）。 */
export const GATEWAY_MODES = Object.freeze([
    {
        value: 'internal',
        label: '内置网关',
        hint: '由扩展在酒馆页面内直接调用 ai- 与 ver- 渠道的 Key 池，无需启动 App；pg- / rb- 仍需外部网关。',
    },
    {
        value: 'external',
        label: '外部网关（APK）',
        hint: '连接汇星桥 App 的本地服务，支持全部渠道（ai- / pg- / ver- / rb-），需要 App 保持运行。',
    },
]);

/** 网关在模型 ID 末尾支持的思考等级后缀。 */
export const THINKING_SUFFIXES = ['-minimal', '-low', '-medium', '-high', '-xhigh'];

export const THINKING_LEVELS = Object.freeze([
    { value: '', label: '默认（不追加后缀）', hint: '完全按所选模型发送' },
    { value: 'minimal', label: 'minimal · 极简思考', hint: '追加 -minimal，速度最快' },
    { value: 'low', label: 'low · 低', hint: '追加 -low' },
    { value: 'medium', label: 'medium · 中', hint: '追加 -medium' },
    { value: 'high', label: 'high · 高', hint: '追加 -high' },
    { value: 'xhigh', label: 'xhigh · 极致', hint: '追加 -xhigh，适合复杂推理' },
]);

/**
 * 网关不支持（或语义不一致）的采样参数：
 * - 原生模式下从界面隐藏，并从请求体里剔除，避免用户调了没反应。
 * - 兼容模式下写入 Custom 的「自定义排除请求体」。
 */
export const UNSUPPORTED_FIELDS = Object.freeze([
    'top_a',
    'min_p',
    'repetition_penalty',
    'frequency_penalty',
    'presence_penalty',
    'seed',
    'n',
    'logit_bias',
    'reasoning_effort',
    'verbosity',
    'web_search',
    'inline_image_quality',
    'request_images',
]);

/** SillyTavern 的「额外参数 · 排除请求体」使用 YAML 列表文本。 */
export const EXCLUDE_BODY_YAML = UNSUPPORTED_FIELDS.map((name) => `- ${name}`).join('\n');

/** 模型目录分组：按模型 ID 前缀归类，顺序即界面显示顺序。 */
export const MODEL_GROUPS = Object.freeze([
    { id: 'ai', prefix: 'ai-', title: 'Gemini API 免费 Key', hint: 'AI Studio API Key 渠道 · 内置网关可用' },
    { id: 'pg', prefix: 'pg-', title: 'Playground 账号池', hint: '网页账号 / Cookie 渠道 · 需要外部网关（APK）' },
    { id: 'ver', prefix: 'ver-', title: 'Vertex Express', hint: 'Express API Key（AQ. 开头）渠道 · 内置网关可用' },
    { id: 'rb', prefix: 'rb-', title: 'Robin（Gemini App）', hint: 'Google OAuth 渠道 · 需要外部网关（APK）' },
    { id: 'other', prefix: '', title: '其他模型', hint: '未归类前缀' },
]);

/** 四个渠道的说明（与 App 保持一致）。 */
export const CHANNELS = Object.freeze([
    {
        id: 'ai',
        prefix: 'ai-',
        title: 'Gemini API 免费 Key',
        desc: 'AI Studio 免费层 API Key 池，本地 RPM / TPM / RPD 限额与自动轮询。',
        internal: true,
    },
    {
        id: 'pg',
        prefix: 'pg-',
        title: 'Playground 账号池',
        desc: '依赖 Google 登录态与网页页面签名，浏览器无法运行，需要外部网关（APK）。',
        internal: false,
    },
    {
        id: 'ver',
        prefix: 'ver-',
        title: 'Vertex Express',
        desc: 'Vertex Express API Key（AQ. 开头）池，4.x 模型自动在 eu.rep / us.rep 间切换，支持本地限速与熔断。',
        internal: true,
    },
    {
        id: 'rb',
        prefix: 'rb-',
        title: 'Robin（Gemini App）',
        desc: 'Google OAuth 令牌调用移动端后端，需要外部网关（APK）。',
        internal: false,
    },
]);

/* ------------------------------------------------------------ 内置网关：ai- 渠道模型目录 */

const AI_INPUT_LIMIT = 1048576;
const AI_OUTPUT_LIMIT = 65536;

/** 与 App 的 GeminiApiModels.NAMES 一致：AI Studio 免费层可用的聊天模型。 */
export const AI_MODEL_NAMES = Object.freeze([
    'gemini-4-hydrogen',
    'gemini-helium',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3-flash-preview',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
]);

const FLASH_LITE_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);

/** 单个模型（每个 Key 各自独立）的官方免费层限额。 */
export function geminiQuotaFor(base) {
    const name = String(base ?? '').trim().toLowerCase().replace(/^models\//, '').replace(/^ai-/, '');
    if (FLASH_LITE_MODELS.has(name)) {
        return { rpm: 15, tpm: 250000, rpd: 500, source: '官方免费层：15 次/分钟 · 25 万 token/分钟 · 500 次/天' };
    }
    return { rpm: 5, tpm: 250000, rpd: 20, source: '官方免费层：5 次/分钟 · 25 万 token/分钟 · 20 次/天' };
}

/** 与 App 的 Catalog.fallbackThinkingLevels 一致的思考等级表（大写）。 */
export function fallbackThinkingLevels(name) {
    const lower = String(name ?? '').trim().toLowerCase();
    if (lower === 'gemini-helium') return ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'];
    if (lower === 'gemini-4-hydrogen' || lower === 'gemini-4-neon') return ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'];
    if (['gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'].includes(lower)) {
        return ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'];
    }
    if (lower.startsWith('gemini-3') || lower.startsWith('gemini-4')) return ['LOW', 'MEDIUM', 'HIGH'];
    return [];
}

/** 内置网关模型目录（带 ai- 前缀）。 */
export function aiModelCatalog() {
    return AI_MODEL_NAMES.map((name) => ({
        id: `ai-${name}`,
        base: name,
        name,
        displayName: name,
        channel: 'ai',
        description: `Gemini API 免费层 · ${name}`,
        inputLimit: AI_INPUT_LIMIT,
        outputLimit: AI_OUTPUT_LIMIT,
        thinkingLevels: fallbackThinkingLevels(name),
        quota: geminiQuotaFor(name),
    }));
}

/* ------------------------------------------------------------ 内置网关：ver- 渠道（Vertex Express） */

/** 与 App 的 VertexModels.NAMES 一致：Vertex Express 已验证的文本聊天模型。 */
export const VERTEX_MODEL_NAMES = Object.freeze([
    'gemini-helium',
    'gemini-4-neon',
    'gemini-4-hydrogen',
    'gemini-4-carbon',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-pro-preview',
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
]);

/** Vertex Express 每模型每分钟请求预算（与 App 的 VertexModels.quotaFor 一致）。 */
export function vertexQuotaFor(base) {
    const name = String(base ?? '').trim().toLowerCase().replace(/^models\//, '').replace(/^ver-/, '');
    if (['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash-image'].includes(name)) {
        return { rpm: 10, officialRpm: 10, source: '官方 Express 速率表：10 次/分钟' };
    }
    if (['gemini-3-flash-preview', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].includes(name)) {
        return { rpm: 10, officialRpm: null, source: 'Dynamic（官方未公布数字）· 本地 10 次/分钟' };
    }
    if (name === 'gemini-3.1-pro-preview') {
        return { rpm: 2, officialRpm: null, source: 'Dynamic（官方未公布数字）· 本地 2 次/分钟' };
    }
    if (name === 'gemini-3.1-flash-lite') {
        return { rpm: 10, officialRpm: null, source: '官方 Express 速率表未列出 · 本地 10 次/分钟' };
    }
    if (['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium'].includes(name)) {
        return { rpm: 3, officialRpm: null, source: '官方 Express 速率表未列出 · 本地 3 次/分钟' };
    }
    return { rpm: 5, officialRpm: null, source: '未收录模型 · 本地 5 次/分钟' };
}

/** 4.x 模型需要在区域端点（eu.rep / us.rep）间切换；其他模型走 global。 */
export function isVertexFourSeries(base) {
    const name = String(base ?? '').trim().toLowerCase().replace(/^models\//, '').replace(/^ver-/, '');
    return name === 'gemini-4' || name.startsWith('gemini-4-');
}

/** 内置网关的 ver- 模型目录（带 ver- 前缀）。 */
export function vertexModelCatalog() {
    return VERTEX_MODEL_NAMES.map((name) => {
        const quota = vertexQuotaFor(name);
        return {
            id: `ver-${name}`,
            base: name,
            name,
            displayName: name,
            channel: 'ver',
            description: `Vertex Express · ${name}`,
            inputLimit: AI_INPUT_LIMIT,
            outputLimit: AI_OUTPUT_LIMIT,
            thinkingLevels: fallbackThinkingLevels(name),
            quota,
        };
    });
}

/**
 * 解析 ver- 模型 ID（含可选思考等级后缀）。
 * 未知的 ver- 名称也会原样透传给上游（新模型无需更新扩展）。
 * @returns {{ requestId: string, base: string, thinking: string | null } | null}
 */
export function parseVertexModel(raw) {
    if (typeof raw !== 'string') return null;
    const requested = raw.trim().replace(/^models\//, '');
    if (!requested.toLowerCase().startsWith('ver-')) return null;
    let base = requested.slice(4);
    if (!base) return null;
    let thinking = null;
    const lower = base.toLowerCase();
    const suffix = THINKING_SUFFIXES.find((item) => lower.endsWith(item));
    if (suffix) {
        const stripped = base.slice(0, -suffix.length);
        if (stripped) {
            base = stripped;
            const level = suffix.slice(1).toUpperCase();
            thinking = fallbackThinkingLevels(base).includes(level) ? level : null;
        }
    }
    return { requestId: requested, base, thinking };
}

/**
 * 解析 ai- 模型 ID（含可选思考等级后缀）。
 * 不是 ai- 或缺少模型名返回 null；思考等级不在支持列表里时 thinking 为 null。
 * @returns {{ requestId: string, base: string, thinking: string | null } | null}
 */
export function parseAiModel(raw) {
    if (typeof raw !== 'string') return null;
    const requested = raw.trim().replace(/^models\//, '');
    if (!requested.toLowerCase().startsWith('ai-')) return null;
    let base = requested.slice(3);
    if (!base) return null;
    let thinking = null;
    const lower = base.toLowerCase();
    const suffix = THINKING_SUFFIXES.find((item) => lower.endsWith(item));
    if (suffix) {
        const stripped = base.slice(0, -suffix.length);
        if (stripped) {
            base = stripped;
            const level = suffix.slice(1).toUpperCase();
            thinking = fallbackThinkingLevels(base).includes(level) ? level : null;
        }
    }
    return { requestId: requested, base, thinking };
}

/** 思考等级映射到 OpenAI 兼容接口的 reasoning_effort。 */
export function thinkingEffortFor(level) {
    const normalized = String(level ?? '').trim().toLowerCase();
    if (normalized === 'minimal') return 'low';
    if (normalized === 'low') return 'low';
    if (normalized === 'xhigh') return 'high';
    if (normalized === 'high') return 'high';
    if (normalized === 'medium') return 'medium';
    return '';
}

const MAX_URL_LENGTH = 2048;
const MAX_MODEL_LENGTH = 256;

/** 毫秒耗时格式化。 */
export function formatMs(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    return `${(ms / 1000).toFixed(2)} s`;
}

export function clampModel(value) {
    return String(value ?? '').trim().slice(0, MAX_MODEL_LENGTH);
}

export function clampUrl(value) {
    return String(value ?? '').trim().slice(0, MAX_URL_LENGTH);
}

/**
 * 把用户填的地址规整成网关的 OpenAI 兼容 API 根（统一以 /v1 结尾）：
 * - 自动补 http:// 与 /v1
 * - 允许直接粘贴 .../v1/chat/completions、.../v1/models、.../v1beta
 * - 拒绝账号密码、查询串、片段、空白控制字符
 *
 * @param {unknown} raw
 * @returns {{ ok: true, url: string } | { ok: false, error: string }}
 */
export function normalizeBaseUrl(raw) {
    let value = String(raw ?? '').trim();
    if (!value) return { ok: false, error: '请填写网关地址' };
    if (value.length > MAX_URL_LENGTH) return { ok: false, error: '地址过长' };
    if (/[\s\u0000-\u001f]/.test(value)) return { ok: false, error: '地址不能包含空格或控制字符' };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;

    let url;
    try {
        url = new URL(value);
    } catch {
        return { ok: false, error: '不是合法的网址' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { ok: false, error: '仅支持 http / https 地址' };
    }
    if (url.username || url.password) {
        return { ok: false, error: '地址里不能包含账号或密码' };
    }
    if (url.search || url.hash) {
        return { ok: false, error: '地址里不能带 ? 查询参数或 # 片段' };
    }

    let path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
    path = path.replace(/\/chat\/completions$/i, '');
    path = path.replace(/\/models$/i, '');
    if (/\/v1beta$/i.test(path)) path = path.replace(/\/v1beta$/i, '/v1');
    else if (!/\/v1$/i.test(path)) path = path ? `${path}/v1` : '/v1';

    const port = url.port ? `:${url.port}` : '';
    return { ok: true, url: `${url.protocol}//${url.hostname}${port}${path}` };
}

/** 判断某个地址是否是内置网关的哨兵地址。 */
export function isInternalBaseUrl(raw) {
    const normalized = normalizeBaseUrl(raw);
    if (!normalized.ok) return false;
    try {
        const a = new URL(normalized.url);
        const b = new URL(INTERNAL_BASE_URL);
        return a.protocol === b.protocol && a.hostname === b.hostname && a.port === b.port && a.pathname === b.pathname;
    } catch {
        return false;
    }
}

/**
 * 规整 Gemini API 根地址（内置网关的中转 / 反代）：
 * - 空字符串返回空（使用官方默认）
 * - 统一以 /v1beta 结尾（自动补 http://；把 /v1 或 /openai 后缀转换掉）
 * - 拒绝账号密码、查询串、片段
 * @returns {{ ok: true, url: string } | { ok: false, error: string }}
 */
export function normalizeGeminiBase(raw) {
    let value = String(raw ?? '').trim();
    if (!value) return { ok: true, url: '' };
    if (value.length > MAX_URL_LENGTH) return { ok: false, error: '地址过长' };
    if (/[\s\u0000-\u001f]/.test(value)) return { ok: false, error: '地址不能包含空格或控制字符' };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;

    let url;
    try {
        url = new URL(value);
    } catch {
        return { ok: false, error: '不是合法的网址' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { ok: false, error: '仅支持 http / https 地址' };
    }
    if (url.username || url.password) return { ok: false, error: '地址里不能包含账号或密码' };
    if (url.search || url.hash) return { ok: false, error: '地址里不能带 ? 查询参数或 # 片段' };

    let path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
    path = path.replace(/\/openai(\/chat\/completions)?$/i, '');
    path = path.replace(/\/chat\/completions$/i, '');
    if (/\/v1beta$/i.test(path)) {
        // 已是目标形态
    } else if (/\/v1$/i.test(path)) {
        path = path.replace(/\/v1$/i, '/v1beta');
    } else if (!path) {
        path = '/v1beta';
    } else {
        path = `${path}/v1beta`;
    }
    const port = url.port ? `:${url.port}` : '';
    return { ok: true, url: `${url.protocol}//${url.hostname}${port}${path}` };
}

/** 模型 ID 属于哪个展示分组。 */
export function classifyModel(id) {
    if (typeof id !== 'string') return MODEL_GROUPS[MODEL_GROUPS.length - 1];
    const group = MODEL_GROUPS.find((item) => item.prefix && id.startsWith(item.prefix));
    return group || MODEL_GROUPS[MODEL_GROUPS.length - 1];
}

/** 订阅等级门槛（网关在 /v1/models 中以 minimum_tier / minimumTier 标记）。 */
export const MIN_TIER_RANK = Object.freeze({ free: 0, pro: 1, ultra: 2 });
export const MIN_TIER_LABEL = Object.freeze({ free: '免费', pro: 'Pro+', ultra: 'Ultra' });

/** 无网关元数据时的内置兜底标记：pg- 渠道 Neon / 3.1 Pro 需 Pro，Carbon 需 Ultra。 */
export const PG_MODEL_TIERS = Object.freeze({
    'gemini-4-neon': 'pro',
    'gemini-3.1-pro-preview': 'pro',
    'gemini-4-carbon': 'ultra',
});

/** 读取网关模型条目里的等级标记，未标记时按内置表兜底。 */
export function minimumTierForModel(id, meta) {
    const raw = meta?.minimum_tier ?? meta?.minimumTier;
    if (raw && MIN_TIER_RANK[String(raw).toLowerCase()] != null) return String(raw).toLowerCase();
    const clean = String(id ?? '').trim().replace(/^models\//, '').replace(/^pg-/, '');
    return PG_MODEL_TIERS[clean] || 'free';
}

/** 从 /v1/models 载荷提取模型 ID → 等级标记映射。 */
export function extractModelTiers(payload) {
    const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
    const tiers = {};
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const id = String(item.id ?? item.name ?? '').trim().replace(/^models\//, '');
        if (!id) continue;
        tiers[id] = {
            minimumTier: minimumTierForModel(id, item),
            requiresPaidPlan: Boolean(item.requires_paid_plan ?? item.requiresPaidPlan),
        };
    }
    return tiers;
}

/** 从 /v1/models 或 /v1beta/models 载荷里提取去重后的模型 ID 列表。 */
export function extractModelIds(payload, maxTier = null) {
    const list = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.models)
            ? payload.models
            : [];
    const limit = maxTier ? MIN_TIER_RANK[String(maxTier).toLowerCase()] : null;
    const seen = new Set();
    const ids = [];
    for (const item of list) {
        let id = typeof item === 'string' ? item : item?.id ?? item?.name ?? '';
        id = String(id).trim().replace(/^models\//, '');
        if (!id || id.length > MAX_MODEL_LENGTH || seen.has(id)) continue;
        if (limit != null && MIN_TIER_RANK[minimumTierForModel(id, item)] > limit) continue;
        seen.add(id);
        ids.push(id);
    }
    return ids;
}

/** 判断一个模型 ID 是否已经带思考等级后缀。 */
export function hasThinkingSuffix(model) {
    if (typeof model !== 'string') return false;
    const lower = model.toLowerCase();
    return THINKING_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/** 按思考等级给模型 ID 追加后缀；已有后缀或等级为空时原样返回。 */
export function withThinkingSuffix(model, level) {
    if (typeof model !== 'string' || !model) return model;
    if (!level || !THINKING_SUFFIXES.includes(`-${level}`)) return model;
    if (hasThinkingSuffix(model)) return model;
    return `${model}-${level}`;
}

/** 从 OpenAI 响应里提取文本内容（兼容字符串与分段数组两种形态）。 */
export function normalizeMessageContent(content) {
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
        return content
            .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
            .join('')
            .trim();
    }
    return '';
}

/** 从错误载荷里尽量提取可读提示。 */
export function extractErrorMessage(payload, status) {
    if (!payload) return `HTTP ${status || '错误'}`;
    if (typeof payload === 'string') return payload.trim().slice(0, 240) || `HTTP ${status || '错误'}`;
    if (typeof payload.error === 'string') return payload.error.slice(0, 240);
    if (payload.error && typeof payload.error === 'object') {
        const message = payload.error.message || payload.error.type || payload.error.code;
        if (message) return String(message).slice(0, 240);
    }
    if (typeof payload.message === 'string') return payload.message.slice(0, 240);
    if (typeof payload.detail === 'string') return payload.detail.slice(0, 240);
    return `HTTP ${status || '错误'}`;
}

/** 用于日志 / 诊断的 URL 安全显示（去掉可能携带的密钥，当前地址不含凭据，仅作双保险）。 */
export function displayUrl(raw) {
    try {
        const url = new URL(raw);
        return `${url.protocol}//${url.host}${url.pathname}`;
    } catch {
        return String(raw ?? '').slice(0, 200);
    }
}

/* ------------------------------------------------------------ Key / 记录工具 */

/** 去掉粘贴带进来的空白、引号与常见前缀。 */
export function cleanKey(raw) {
    let value = String(raw ?? '').trim();
    value = value.replace(/^["'`]+|["'`,;]+$/g, '').trim();
    value = value.replace(/^(?:api[_-]?key|key)\s*[:=]\s*/i, '').trim();
    return value;
}

/** 从多行文本里解析出一批 Key（去重、去空、过滤明显不合法的项）。 */
export function parseKeyLines(text) {
    const lines = String(text ?? '').split(/[\r\n,;]+/).map(cleanKey).filter(Boolean);
    const seen = new Set();
    const keys = [];
    const rejected = [];
    for (const key of lines) {
        if (!/^[A-Za-z0-9_.-]{12,256}$/.test(key)) {
            rejected.push(key.slice(0, 24));
            continue;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
    }
    return { keys, rejected };
}

/** 解析 Vertex Express Key（AQ. 开头）文本，去重并过滤明显不合法的项。 */
export function parseVertexKeyLines(text) {
    const lines = String(text ?? '').split(/[\r\n,;]+/).map(cleanKey).filter(Boolean);
    const seen = new Set();
    const keys = [];
    const rejected = [];
    for (const key of lines) {
        if (!/^AQ\.[A-Za-z0-9_.-]{8,250}$/.test(key)) {
            rejected.push(key.slice(0, 24));
            continue;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        keys.push(key);
    }
    return { keys, rejected };
}

/**
 * 把一段粘贴文本按 Key 前缀分流：
 * - `AQ.` 开头 → Vertex Express（ver- 渠道）
 * - 其他合法 Key（通常 AIza 开头）→ Gemini API 免费 Key（ai- 渠道）
 * 返回两路各自的解析结果，方便导入弹窗预览与分别入池。
 */
export function splitCredentialText(text) {
    const lines = String(text ?? '').split(/[\r\n,;]+/).map(cleanKey).filter(Boolean);
    const aiLines = [];
    const vertexLines = [];
    for (const line of lines) {
        if (isVertexKey(line)) vertexLines.push(line);
        else aiLines.push(line);
    }
    const ai = parseKeyLines(aiLines.join('\n'));
    const vertex = parseVertexKeyLines(vertexLines.join('\n'));
    return { ai, vertex, rejected: [...ai.rejected, ...vertex.rejected] };
}

/** 掩码显示 Key：保留头尾便于辨认。 */
export function maskKey(key) {
    const value = String(key ?? '').trim();
    if (!value) return '';
    if (value.length <= 8) return `${value.slice(0, 2)}••••`;
    if (value.length <= 14) return `${value.slice(0, 4)}••••${value.slice(-2)}`;
    return `${value.slice(0, 6)}••••••${value.slice(-4)}`;
}

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 1..999 的中文数字（与 App 的「密钥一 / 密钥二」命名一致）。 */
export function chineseNumber(n) {
    const value = Math.max(1, Math.min(999, Math.floor(Number(n) || 1)));
    if (value < 10) return CHINESE_DIGITS[value];
    if (value < 20) return `十${value % 10 ? CHINESE_DIGITS[value % 10] : ''}`;
    if (value < 100) {
        const tens = Math.floor(value / 10);
        const ones = value % 10;
        return `${CHINESE_DIGITS[tens]}十${ones ? CHINESE_DIGITS[ones] : ''}`;
    }
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    if (!rest) return `${CHINESE_DIGITS[hundreds]}百`;
    if (rest < 10) return `${CHINESE_DIGITS[hundreds]}百零${CHINESE_DIGITS[rest]}`;
    if (rest < 20) return `${CHINESE_DIGITS[hundreds]}百一十${rest % 10 ? CHINESE_DIGITS[rest % 10] : ''}`;
    return `${CHINESE_DIGITS[hundreds]}百${chineseNumber(rest)}`;
}

/** 生成下一个未使用的「密钥X」标签。 */
export function nextKeyLabel(existingLabels) {
    const used = new Set((existingLabels || []).map((label) => String(label)));
    for (let i = 1; i <= 999; i += 1) {
        const label = `密钥${chineseNumber(i)}`;
        if (!used.has(label)) return label;
    }
    return `密钥${(existingLabels || []).length + 1}`;
}

/** 本地日期键（YYYY-MM-DD），用于「今日」统计与记录过滤。 */
export function localDayKey(ts = Date.now()) {
    const date = new Date(ts);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/** 时间展示：HH:mm:ss。 */
export function formatClock(ts) {
    const date = new Date(Number(ts) || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
}

/** 中文数字友好的本地时间：MM-DD HH:mm:ss。 */
export function formatDateTime(ts) {
    const date = new Date(Number(ts) || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${mm}-${dd} ${formatClock(ts)}`;
}

/** 粗略估算文本 token 数（中文约 1 字 1 token，英文约 4 字符 1 token）。 */
export function estimateTextTokens(text) {
    const value = String(text ?? '');
    if (!value) return 0;
    let cjk = 0;
    for (const ch of value) {
        if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch)) cjk += 1;
    }
    const other = value.length - cjk;
    return Math.max(1, Math.ceil(cjk * 1.05 + other / 3.8));
}

/** 粗略估算 messages 的输入 token（含角色与分段内容）。 */
export function estimateMessagesTokens(messages) {
    if (!Array.isArray(messages)) return 0;
    let total = 0;
    for (const message of messages) {
        if (!message || typeof message !== 'object') continue;
        total += 4;
        const content = message.content;
        if (typeof content === 'string') {
            total += estimateTextTokens(content);
        } else if (Array.isArray(content)) {
            for (const part of content) {
                if (typeof part === 'string') total += estimateTextTokens(part);
                else if (typeof part?.text === 'string') total += estimateTextTokens(part.text);
                else if (part?.type === 'image_url') total += 256;
            }
        }
    }
    return total;
}

/** 从 messages 里取最后一条用户消息文本，用于记录里的请求预览。 */
export function lastUserPreview(messages, limit = 160) {
    if (!Array.isArray(messages)) return '';
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i];
        if (!message || message.role !== 'user') continue;
        let text = '';
        if (typeof message.content === 'string') text = message.content;
        else if (Array.isArray(message.content)) {
            text = message.content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join(' ');
        }
        text = text.replace(/\s+/g, ' ').trim();
        if (text) return text.length > limit ? `${text.slice(0, limit)}…` : text;
    }
    return '';
}

/** 悬浮窗默认参数。 */
export const FLOATING_DEFAULTS = Object.freeze({
    enabled: true,
    width: 300,
    opacity: 0.92,
    x: null,
    y: null,
    collapsed: false,
});
