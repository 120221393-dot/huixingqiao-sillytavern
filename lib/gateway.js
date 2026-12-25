/**
 * 汇星桥 SillyTavern 扩展 · 网关 HTTP 客户端
 *
 * 这里的请求都直接从浏览器发出（酒馆页面 → 汇星桥 App 本地服务），
 * 用于管理面板里的检测、模型目录与测试对话；正式聊天请求由酒馆自己的
 * Chat Completion 通道发送。API Key 只在调用参数里出现，不写入设置。
 */

import { extractErrorMessage, extractModelIds, extractModelTiers, normalizeMessageContent } from './config.js';

const PROBE_TIMEOUT = 8000;
const CHAT_TIMEOUT = 120000;

async function fetchWithTimeout(url, options = {}, timeoutMs = PROBE_TIMEOUT) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function readJson(response) {
    try {
        const text = await response.text();
        if (!text) return null;
        try {
            return JSON.parse(text);
        } catch {
            return text.slice(0, 500);
        }
    } catch {
        return null;
    }
}

function networkHint(error) {
    if (error?.name === 'AbortError') {
        return '连接超时：请确认手机/电脑上的汇星桥 App 已启动本地服务，地址与端口正确。';
    }
    if (typeof location !== 'undefined' && location.protocol === 'https:') {
        return '无法连接：酒馆是 HTTPS 页面时，浏览器会拦截对 http:// 网关的请求；请确认地址正确，或改用 http 访问酒馆。';
    }
    return '无法连接或请求被浏览器拦截：请确认汇星桥已启动、地址正确；跨设备需在 App 开启「局域网访问」。';
}

/**
 * 探测网关可达性 / 校验密钥 / 拉取模型列表。
 * 不带 Key 时，网关返回 401 也说明它在线（已启用密钥保护）。
 *
 * @param {string} baseUrl 已规整的 .../v1 地址
 * @param {{ apiKey?: string, timeoutMs?: number }} [options]
 */
export async function probeGateway(baseUrl, { apiKey = '', timeoutMs = PROBE_TIMEOUT } = {}) {
    const started = Date.now();
    const headers = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const mixedContent = typeof location !== 'undefined'
        && location.protocol === 'https:'
        && /^http:\/\//i.test(baseUrl);
    if (mixedContent) {
        return {
            ok: false,
            network: true,
            mixedContent: true,
            status: 0,
            elapsed: 0,
            models: [],
            message: '酒馆当前是 HTTPS 页面，浏览器会拦截 http:// 网关请求。请改用 http 访问酒馆，或给酒馆配置 HTTPS 反代时注意本地网关的跨协议限制。',
        };
    }

    try {
        const response = await fetchWithTimeout(
            `${baseUrl}/models`,
            { method: 'GET', headers, cache: 'no-store', credentials: 'omit', mode: 'cors' },
            timeoutMs,
        );
        const elapsed = Date.now() - started;
        const payload = await readJson(response);

        if (response.ok) {
            const models = extractModelIds(payload);
            const modelTiers = extractModelTiers(payload);
            return {
                ok: true,
                status: response.status,
                elapsed,
                models,
                modelTiers,
                message: models.length ? `网关在线，返回 ${models.length} 个模型。` : '网关在线，但模型目录为空（请确认各渠道已启用并配置好凭据）。',
            };
        }

        if (response.status === 401) {
            return {
                ok: false,
                status: 401,
                elapsed,
                models: [],
                needsKey: true,
                message: apiKey
                    ? 'API Key 无效或已更换（401）。请到汇星桥 App 概览页重新复制「本地 API Key」。'
                    : '网关在线，但需要本地 API Key（401）。填入下方密钥即可拉取模型列表。',
            };
        }
        if (response.status === 403) {
            return {
                ok: false,
                status: 403,
                elapsed,
                models: [],
                needsKey: !apiKey,
                message: apiKey
                    ? '网关在线，但拒绝了这次请求（403）：请检查 App 是否开启了「局域网访问」以及地址是否与展示的一致。'
                    : '网关在线，但拒绝了未带密钥的跨域探测（403）。填入本地 API Key 后再检测。',
            };
        }
        if (response.status === 503) {
            return {
                ok: false,
                status: 503,
                elapsed,
                models: [],
                message: `网关正在启动或未就绪（503）：${extractErrorMessage(payload, 503)}`,
            };
        }
        return {
            ok: false,
            status: response.status,
            elapsed,
            models: [],
            message: `网关返回 HTTP ${response.status}：${extractErrorMessage(payload, response.status)}`,
        };
    } catch (error) {
        return {
            ok: false,
            network: true,
            status: 0,
            elapsed: Date.now() - started,
            models: [],
            message: networkHint(error),
        };
    }
}

/**
 * 发送一条非流式测试对话（只取很短回复），验证密钥、模型与链路是否真的可用。
 *
 * @param {string} baseUrl 已规整的 .../v1 地址
 * @param {string} apiKey 本地 API Key（仅本次请求使用）
 * @param {string} model 模型 ID（不带思考后缀时会按网关规则自动处理）
 * @param {{ timeoutMs?: number }} [options]
 */
export async function testChatCompletion(baseUrl, apiKey, model, { timeoutMs = CHAT_TIMEOUT } = {}) {
    const started = Date.now();
    const mixedContent = typeof location !== 'undefined'
        && location.protocol === 'https:'
        && /^http:\/\//i.test(baseUrl);
    if (mixedContent) {
        return {
            ok: false,
            mixedContent: true,
            elapsed: 0,
            message: '酒馆当前是 HTTPS 页面，浏览器会拦截 http:// 网关请求；无法在页面内发送测试对话。',
        };
    }

    try {
        const headers = {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        const response = await fetchWithTimeout(
            `${baseUrl}/chat/completions`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model,
                    messages: [{ role: 'user', content: '请只回复四个字：汇星桥通。' }],
                    max_tokens: 32,
                    temperature: 0,
                    stream: false,
                }),
                cache: 'no-store',
                credentials: 'omit',
                mode: 'cors',
            },
            timeoutMs,
        );
        const elapsed = Date.now() - started;
        const payload = await readJson(response);

        if (!response.ok) {
            return {
                ok: false,
                status: response.status,
                elapsed,
                message: extractErrorMessage(payload, response.status),
            };
        }

        const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
        const content = normalizeMessageContent(choice?.message?.content ?? choice?.text ?? '');
        return {
            ok: true,
            status: response.status,
            elapsed,
            model: typeof payload?.model === 'string' && payload.model ? payload.model : model,
            content: content || '（网关返回了空内容）',
            finishReason: choice?.finish_reason ?? null,
            usage: payload?.usage ?? null,
        };
    } catch (error) {
        return {
            ok: false,
            network: true,
            elapsed: Date.now() - started,
            message: error?.name === 'AbortError'
                ? '测试请求超时（120 秒）：上游模型可能繁忙，或该模型不支持当前渠道。'
                : networkHint(error),
        };
    }
}
