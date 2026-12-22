/**
 * 汇星桥 SillyTavern 扩展 · 通过酒馆服务端访问外部网关（APK）
 *
 * 浏览器直接跨域访问 http://127.0.0.1:18080 可能被 CORS / 混合内容拦截，
 * 因此探测外部网关、拉取模型和测试对话统一走酒馆的 /api/backends/chat-completions/* 接口，
 * 由酒馆服务端转发（与酒馆正常聊天完全相同的链路）。
 */

import {
    extractErrorMessage,
    extractModelIds,
    formatMs,
    normalizeMessageContent,
} from './config.js';
import { getRequestHeadersSafe } from './st-bridge.js';

function headersToYaml(apiKey) {
    const key = String(apiKey ?? '').trim();
    return key ? `Authorization: Bearer ${key}` : '';
}

async function parseJsonSafe(response) {
    try {
        const text = await response.text();
        if (!text) return null;
        try {
            return JSON.parse(text);
        } catch {
            return text;
        }
    } catch {
        return null;
    }
}

/**
 * 通过酒馆服务端探测外部网关并读取模型列表。
 * @param {string} baseUrl 规整后的网关根地址（以 /v1 结尾）
 * @param {string} [apiKey] 本地 API Key（可选；网关若要求鉴权则必须）
 * @returns {Promise<{ ok: boolean, status?: number, elapsed: number, models: string[], message: string, needsKey?: boolean, network?: boolean, mixedContent?: boolean }>}
 */
export async function probeGatewayViaSt(baseUrl, apiKey = '') {
    const started = Date.now();
    const key = String(apiKey ?? '').trim();
    const body = {
        chat_completion_source: 'custom',
        reverse_proxy: false,
        custom_url: baseUrl,
        custom_include_headers: headersToYaml(key),
        custom_include_body: '',
        custom_exclude_body: '',
    };

    if (typeof location !== 'undefined' && location.protocol === 'https:' && /^http:\/\//i.test(baseUrl)) {
        return {
            ok: false,
            elapsed: 0,
            models: [],
            mixedContent: true,
            message: '酒馆页面是 HTTPS，而网关是 HTTP：浏览器会拦截混合内容，请求无法到达。请改用 HTTPS 访问酒馆，或在同一台机器的 http://127.0.0.1 打开酒馆。',
        };
    }

    try {
        const response = await fetch('/api/backends/chat-completions/status', {
            method: 'POST',
            headers: getRequestHeadersSafe(),
            body: JSON.stringify(body),
        });
        const elapsed = Date.now() - started;
        const payload = await parseJsonSafe(response);

        if (!response.ok) {
            const message = response.status === 404
                ? '酒馆服务端没有 /api/backends/chat-completions/status 接口（酒馆版本过旧？）。'
                : extractErrorMessage(payload, response.status);
            return { ok: false, status: response.status, elapsed, models: [], message: `外部网关请求失败：${message}` };
        }
        if (payload && typeof payload === 'object' && payload.error) {
            const raw = extractErrorMessage(payload, 0);
            const needsKey = /401|invalid api key|unauthori[sz]ed|missing/i.test(raw);
            return {
                ok: false,
                status: needsKey ? 401 : 0,
                elapsed,
                models: [],
                needsKey,
                message: needsKey
                    ? (key ? `外部网关拒绝了该 Key：${raw}` : '外部网关在线，但需要本地 API Key：请在上方填入 App 概览页的「本地 API Key」后再检测。')
                    : `外部网关返回错误：${raw}`,
            };
        }
        const models = extractModelIds(payload);
        if (!models.length) {
            return {
                ok: false,
                status: 0,
                elapsed,
                models: [],
                message: '已连接到外部网关，但没有拿到模型列表：请确认 App 里已启用渠道并添加了账号 / Key。',
            };
        }
        return {
            ok: true,
            status: 200,
            elapsed,
            models,
            message: `外部网关在线 · ${models.length} 个模型${elapsed ? ` · ${formatMs(elapsed)}` : ''}`,
        };
    } catch (error) {
        const elapsed = Date.now() - started;
        const message = error instanceof Error ? error.message : String(error);
        return {
            ok: false,
            elapsed,
            models: [],
            network: true,
            message: `无法连接酒馆服务端接口：${message}`,
        };
    }
}

/**
 * 通过酒馆服务端向外部网关发一条很短的测试对话。
 * @param {{ baseUrl: string, apiKey?: string, model: string }} options
 */
export async function testChatViaSt({ baseUrl, apiKey = '', model }) {
    const started = Date.now();
    const body = {
        chat_completion_source: 'custom',
        reverse_proxy: false,
        custom_url: baseUrl,
        custom_include_headers: headersToYaml(apiKey),
        custom_include_body: '',
        custom_exclude_body: '',
        model,
        messages: [{ role: 'user', content: '请只回复四个字：汇星桥通。' }],
        max_tokens: 32,
        max_completion_tokens: 32,
        temperature: 0,
        stream: false,
    };
    try {
        const response = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: getRequestHeadersSafe(),
            body: JSON.stringify(body),
        });
        const elapsed = Date.now() - started;
        const payload = await parseJsonSafe(response);
        if (!response.ok) {
            return {
                ok: false,
                elapsed,
                status: response.status,
                model,
                message: extractErrorMessage(payload, response.status),
            };
        }
        if (payload && typeof payload === 'object' && payload.error) {
            return {
                ok: false,
                elapsed,
                status: response.status,
                model,
                message: extractErrorMessage(payload, response.status),
            };
        }
        const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
        const content = normalizeMessageContent(choice?.message?.content);
        return {
            ok: true,
            elapsed,
            status: response.status,
            model: payload?.model || model,
            content,
            finishReason: choice?.finish_reason || '',
            usage: payload?.usage || null,
            message: content ? '' : '上游返回了空内容。',
        };
    } catch (error) {
        return {
            ok: false,
            elapsed: Date.now() - started,
            model,
            message: error instanceof Error ? error.message : String(error),
        };
    }
}
