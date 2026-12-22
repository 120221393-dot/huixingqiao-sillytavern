/**
 * 汇星桥 SillyTavern 扩展 · 常量、默认值与纯函数工具
 *
 * 这个模块不触碰 DOM，也不读写酒馆状态，方便单独测试。
 */

export const VERSION = '2.0.0';

/** 在 Custom Providers API 中登记的子 Provider ID（稳定，不要改）。 */
export const PROVIDER_ID = 'huixingqiao';

/** 在酒馆 extension_settings 中保存本扩展设置的键名。 */
export const SETTINGS_KEY = 'huixingqiao';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:18080/v1';

export const MAIN_REPO_URL = 'https://github.com/120221393-dot/huixingqiao';
export const EXTENSION_REPO_URL = 'https://github.com/120221393-dot/huixingqiao-sillytavern';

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
    { id: 'ai', prefix: 'ai-', title: 'Gemini API 免费 Key', hint: 'AI Studio API Key 渠道' },
    { id: 'pg', prefix: 'pg-', title: 'Playground 账号池', hint: '网页账号 / Cookie 渠道' },
    { id: 'ver', prefix: 'ver-', title: 'Vertex Express', hint: 'Express API Key 渠道' },
    { id: 'rb', prefix: 'rb-', title: 'Robin（Gemini App）', hint: 'Google OAuth 渠道' },
    { id: 'other', prefix: '', title: '其他模型', hint: '未归类前缀' },
]);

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

/** 模型 ID 属于哪个展示分组。 */
export function classifyModel(id) {
    if (typeof id !== 'string') return MODEL_GROUPS[MODEL_GROUPS.length - 1];
    const group = MODEL_GROUPS.find((item) => item.prefix && id.startsWith(item.prefix));
    return group || MODEL_GROUPS[MODEL_GROUPS.length - 1];
}

/** 从 /v1/models 或 /v1beta/models 载荷里提取去重后的模型 ID 列表。 */
export function extractModelIds(payload) {
    const list = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.models)
            ? payload.models
            : [];
    const seen = new Set();
    const ids = [];
    for (const item of list) {
        let id = typeof item === 'string' ? item : item?.id ?? item?.name ?? '';
        id = String(id).trim().replace(/^models\//, '');
        if (!id || id.length > MAX_MODEL_LENGTH || seen.has(id)) continue;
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
