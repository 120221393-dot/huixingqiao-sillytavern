/**
 * 汇星桥 SillyTavern 扩展 · 内置网关引擎（浏览器内运行，无需 APK）
 *
 * 工作原理：
 * 1. 扩展把酒馆的「汇星桥」连接指向哨兵地址 http://huixingqiao.local/v1；
 * 2. 引擎在页面内接管 fetch：凡是发往哨兵地址的
 *    /api/backends/chat-completions/status（模型列表）与 /generate（对话）
 *    都不再交给酒馆服务端，而是由内置引擎在浏览器里直接调用
 *    Gemini API 的 OpenAI 兼容端点（generativelanguage.googleapis.com/v1beta/openai）；
 * 3. 引擎实现与 App 的 ai- 渠道相同的核心能力：
 *    - 多 Key 轮询；按（Key × 模型）本地限额：RPM / TPM / RPD（太平洋零点重置）；
 *    - 429 指数冷却 + 自适应降额，401/403 Key 冷却，5xx / 网络错误短暂冷却并切换下一个 Key；
 *    - 思考等级后缀 -minimal/-low/-medium/-high/-xhigh → reasoning_effort；
 *    - 流式 SSE 透传、token 用量统计、调用记录。
 *
 * 只支持 ai- 渠道（Gemini API 免费 Key）；pg-/ver-/rb- 渠道依赖 WebView 签名与 Google 登录态，
 * 浏览器无法运行，请继续使用外部网关（APK）。
 */

import {
    GEMINI_API_BASE,
    aiModelCatalog,
    estimateMessagesTokens,
    estimateTextTokens,
    extractErrorMessage,
    isInternalBaseUrl,
    lastUserPreview,
    normalizeGeminiBase,
    normalizeMessageContent,
    parseAiModel,
    thinkingEffortFor,
    geminiQuotaFor,
    localDayKey,
} from './config.js';
import { appendRecord, loadRecords } from './store.js';

const WINDOW_MS = 60000;
const RECOVERY_SUCCESSES = 8;
const MAX_ROUTES_PER_REQUEST = 8;
const KEY_COOLDOWN_MS = 300000; // 401/403
const SERVER_ERROR_COOLDOWN_MS = 20000;
const OTHER_ERROR_COOLDOWN_MS = 15000;
const NETWORK_ERROR_COOLDOWN_MS = 15000;

/** 太平洋时间的日期键（与 App 的 QuotaDay 一致）。 */
export function quotaDayKey(ts = Date.now()) {
    try {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Los_Angeles',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(new Date(ts));
    } catch {
        return new Date(ts).toISOString().slice(0, 10);
    }
}

/** 单个（Key × 模型）的本地配额状态，对应 App 的 GeminiApiQuotaState。 */
export class QuotaState {
    constructor(quota) {
        this.quota = quota;
        this.rpmHits = [];
        this.tpmEvents = [];
        this.rpdDay = '';
        this.rpdCount = 0;
        this.limit = quota.rpm;
        this.cooldownUntil = 0;
        this.strikes = 0;
        this.successes = 0;
        this.lastError = '';
    }

    rollDay(dayKey) {
        if (this.rpdDay !== dayKey) {
            this.rpdDay = dayKey;
            this.rpdCount = 0;
        }
    }

    prune(now) {
        while (this.rpmHits.length && now - this.rpmHits[0] >= WINDOW_MS) this.rpmHits.shift();
    }

    pruneTokens(now) {
        while (this.tpmEvents.length && now - this.tpmEvents[0].t >= WINDOW_MS) this.tpmEvents.shift();
    }

    tokensInWindow(now) {
        this.pruneTokens(now);
        return this.tpmEvents.reduce((sum, item) => sum + item.tokens, 0);
    }

    /** 发送前检查：冷却中或 RPM / RPD / TPM 任一触顶都拒绝。 */
    canAccept(now, dayKey) {
        if (this.cooldownUntil > now) return false;
        this.prune(now);
        this.rollDay(dayKey);
        return this.rpmHits.length < this.limit
            && this.rpdCount < this.quota.rpd
            && this.tokensInWindow(now) < this.quota.tpm;
    }

    recordRequest(now, dayKey) {
        this.rollDay(dayKey);
        this.rpmHits.push(now);
        this.rpdCount += 1;
    }

    recordTokens(now, tokens) {
        const value = Number(tokens);
        if (!Number.isFinite(value) || value <= 0) return;
        this.tpmEvents.push({ t: now, tokens: value });
        this.pruneTokens(now);
    }

    usedInWindow(now) {
        this.prune(now);
        return this.rpmHits.length;
    }

    oldestHit(now) {
        this.prune(now);
        return this.rpmHits.length ? this.rpmHits[0] : Number.MAX_SAFE_INTEGER;
    }

    dayRemaining(dayKey) {
        this.rollDay(dayKey);
        return Math.max(0, this.quota.rpd - this.rpdCount);
    }
}

function abortError() {
    try {
        return new DOMException('The operation was aborted.', 'AbortError');
    } catch {
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        return error;
    }
}

function isAbortError(error) {
    return Boolean(error) && (error.name === 'AbortError' || error.code === 20);
}

function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
}

function errorResponse(status, message, code = 'hxq_error') {
    return jsonResponse({ error: { message, type: 'hxq_error', code } }, status);
}

function upstreamErrorMessage(rawText, status) {
    let parsed = null;
    if (rawText) {
        try { parsed = JSON.parse(rawText); } catch { parsed = null; }
    }
    const message = parsed ? extractErrorMessage(parsed, status) : String(rawText || '').trim().slice(0, 240);
    if (message) return message;
    if (status === 429) return '上游返回 429（免费层额度或频率超限）';
    if (status === 401 || status === 403) return `上游返回 ${status}（API Key 无效或没有权限）`;
    return `上游返回 HTTP ${status}`;
}

function truncate(value, limit = 200) {
    const text = String(value ?? '');
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function buildUpstreamBody(stBody, { base, thinking, dropReasoning = false }) {
    const payload = {
        model: base,
        messages: Array.isArray(stBody.messages) ? stBody.messages : [],
        stream: Boolean(stBody.stream),
    };
    const passThrough = ['temperature', 'max_tokens', 'max_completion_tokens', 'top_p', 'stop', 'tools', 'tool_choice'];
    for (const field of passThrough) {
        if (stBody[field] !== undefined && stBody[field] !== null) payload[field] = stBody[field];
    }
    if (stBody.response_format && typeof stBody.response_format === 'object') {
        payload.response_format = stBody.response_format;
    } else if (stBody.json_schema && stBody.json_schema.value) {
        payload.response_format = {
            type: 'json_schema',
            json_schema: {
                name: stBody.json_schema.name || 'response',
                strict: stBody.json_schema.strict ?? true,
                schema: stBody.json_schema.value,
            },
        };
    }
    if (thinking && !dropReasoning) {
        const effort = thinkingEffortFor(thinking);
        if (effort) payload.reasoning_effort = effort;
    }
    return payload;
}

/** SSE 缓冲解析：从 OpenAI 兼容流里提取文本、finish_reason 与 usage。 */
class SseAccumulator {
    constructor() {
        this.decoder = new TextDecoder();
        this.buffer = '';
        this.content = '';
        this.usage = null;
        this.finishReason = '';
        this.streamError = '';
    }

    push(chunk) {
        try {
            this.buffer += this.decoder.decode(chunk, { stream: true });
        } catch {
            return;
        }
        let index;
        while ((index = this.buffer.indexOf('\n')) >= 0) {
            const line = this.buffer.slice(0, index).replace(/\r$/, '').trim();
            this.buffer = this.buffer.slice(index + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            let obj;
            try { obj = JSON.parse(data); } catch { continue; }
            if (obj?.error) {
                this.streamError = truncate(extractErrorMessage(obj, 0) || '上游流式响应报错', 200);
                continue;
            }
            const choice = Array.isArray(obj?.choices) ? obj.choices[0] : null;
            if (choice) {
                const delta = choice.delta || {};
                if (typeof delta.content === 'string') this.content += delta.content;
                else if (Array.isArray(delta.content)) this.content += normalizeMessageContent(delta.content);
                if (choice.finish_reason) this.finishReason = String(choice.finish_reason);
            }
            if (obj?.usage && typeof obj.usage === 'object') this.usage = obj.usage;
        }
    }

    finish() {
        try {
            this.buffer += this.decoder.decode();
        } catch { /* 忽略 */ }
    }
}

/**
 * @param {{
 *   getSettings: () => any,
 *   fetchImpl?: typeof fetch,
 *   notify?: (message: string, type?: string) => void,
 *   onChange?: () => void,
 * }} options
 */
export function createEngine(options) {
    const getSettings = options.getSettings;
    const nativeFetch = options.fetchImpl || (globalThis.fetch ? globalThis.fetch.bind(globalThis) : null);
    const notify = options.notify || (() => {});
    const onChange = options.onChange || (() => {});

    const keyRuntime = new Map(); // keyId -> { cooldownUntil, lastError, uses, errors }
    const routeRuntime = new Map(); // `${keyId}|${base}` -> QuotaState
    let cursor = 0;
    let patched = false;
    let savedFetch = null;

    function keyRtOf(keyId) {
        let rt = keyRuntime.get(keyId);
        if (!rt) {
            rt = { cooldownUntil: 0, lastError: '', uses: 0, errors: 0 };
            keyRuntime.set(keyId, rt);
        }
        return rt;
    }

    function routeStateOf(keyId, base) {
        const id = `${keyId}|${base.toLowerCase()}`;
        let state = routeRuntime.get(id);
        if (!state) {
            state = new QuotaState(geminiQuotaFor(base));
            routeRuntime.set(id, state);
        }
        return state;
    }

    function orderedRoutes(keys, base, now) {
        const dayKey = quotaDayKey(now);
        const count = keys.length;
        if (!count) return [];
        const start = ((cursor % count) + count) % count;
        cursor = (cursor + 1) % 1000000;
        const ready = [];
        const limited = [];
        const cooling = [];
        for (let i = 0; i < count; i += 1) {
            const key = keys[(start + i) % count];
            const keyRt = keyRtOf(key.id);
            const state = routeStateOf(key.id, base);
            const route = { key, keyRt, state, label: key.label || 'Key' };
            if (keyRt.cooldownUntil > now || state.cooldownUntil > now) {
                cooling.push(route);
            } else if (!state.canAccept(now, dayKey)) {
                limited.push(route);
            } else {
                ready.push(route);
            }
        }
        limited.sort((a, b) => a.state.oldestHit(now) - b.state.oldestHit(now));
        cooling.sort((a, b) => Math.max(a.keyRt.cooldownUntil, a.state.cooldownUntil) - Math.max(b.keyRt.cooldownUntil, b.state.cooldownUntil));
        return [...ready, ...limited, ...cooling];
    }

    function markSuccess(route) {
        route.keyRt.lastError = '';
        const state = route.state;
        state.cooldownUntil = 0;
        state.strikes = 0;
        state.lastError = '';
        state.successes += 1;
        if (state.successes >= RECOVERY_SUCCESSES && state.limit < state.quota.rpm) {
            state.limit += 1;
            state.successes = 0;
        }
    }

    function markFailure(route, status, message, now) {
        const text = truncate(message, 200);
        route.keyRt.errors += 1;
        route.keyRt.lastError = text;
        const state = route.state;
        if (status === 429) {
            state.strikes += 1;
            const exponent = Math.min(2, Math.max(0, state.strikes - 1));
            const cooldown = Math.min(60000 * (2 ** exponent), 300000);
            state.cooldownUntil = now + cooldown;
            state.limit = Math.max(1, Math.floor((state.limit + 1) / 2));
            state.successes = 0;
            state.lastError = text;
        } else if (status === 401 || status === 403) {
            route.keyRt.cooldownUntil = now + KEY_COOLDOWN_MS;
        } else if (status >= 500 && status <= 599) {
            state.cooldownUntil = now + SERVER_ERROR_COOLDOWN_MS;
            state.lastError = text;
        } else {
            state.cooldownUntil = now + OTHER_ERROR_COOLDOWN_MS;
            state.lastError = text;
        }
    }

    function markRetryable(route, now, cooldownMs, message) {
        const text = truncate(message, 200);
        route.keyRt.errors += 1;
        route.keyRt.lastError = text;
        const state = route.state;
        state.cooldownUntil = now + cooldownMs;
        state.limit = Math.max(1, Math.floor((state.limit + 1) / 2));
        state.successes = 0;
        state.lastError = text;
    }

    function upstreamBase() {
        const settings = getSettings();
        const normalized = normalizeGeminiBase(settings?.internal?.upstreamBase || '');
        return normalized.ok && normalized.url ? normalized.url : GEMINI_API_BASE;
    }

    function activeKeys(settings) {
        const list = Array.isArray(settings?.internal?.keys) ? settings.internal.keys : [];
        return list.filter((item) => item && item.enabled !== false && String(item.key || '').trim());
    }

    function pushRecord(fields) {
        const entry = appendRecord(fields);
        try { onChange(entry); } catch { /* 忽略 */ }
        return entry;
    }

    /* ------------------------------------------------------------ 请求执行 */

    async function runGenerate(stBody, { signal = null, source = 'chat' } = {}) {
        const settings = getSettings();
        const parsed = parseAiModel(stBody.model);
        if (!parsed) {
            return errorResponse(
                400,
                `内置网关当前仅支持 Gemini API 免费 Key（ai-）渠道的模型；模型「${stBody.model || '未指定'}」属于其他渠道，请切换到外部网关（APK）或改选 ai- 模型。`,
                'hxq_unsupported_model',
            );
        }
        if (settings?.internal?.running === false) {
            return errorResponse(503, '内置网关已停止：请在魔法棒菜单的「汇星桥」工作台里启动网关，或切换为外部网关（APK）。', 'hxq_stopped');
        }
        const keys = activeKeys(settings);
        if (!keys.length) {
            return errorResponse(503, '尚未添加 Gemini API 免费 Key：请打开魔法棒菜单的「汇星桥」工作台 → 密钥，粘贴 AI Studio 免费 Key（通常以 AIza 开头）。', 'hxq_no_keys');
        }

        const base = parsed.base;
        const thinking = parsed.thinking;
        const stream = Boolean(stBody.stream);
        const requestPreview = lastUserPreview(stBody.messages);
        const estimatedPrompt = estimateMessagesTokens(stBody.messages);
        const startedAt = Date.now();
        const baseUrl = upstreamBase();
        const endpoint = `${baseUrl}/openai/chat/completions`;
        const routes = orderedRoutes(keys, base, startedAt);
        const attempts = Math.min(routes.length, MAX_ROUTES_PER_REQUEST);
        const attemptLog = [];
        let lastFailure = null;

        for (let i = 0; i < attempts; i += 1) {
            const route = routes[i];
            const now = Date.now();
            if (route.keyRt.cooldownUntil > now || route.state.cooldownUntil > now) {
                const until = Math.max(route.keyRt.cooldownUntil, route.state.cooldownUntil);
                lastFailure = lastFailure || { status: 429, message: `Key「${route.label}」正在冷却，约 ${Math.max(1, Math.ceil((until - now) / 1000))} 秒后可重试。` };
                attemptLog.push({ key: route.label, status: 0, message: '冷却中，跳过' });
                continue;
            }
            const dayKey = quotaDayKey(now);
            if (!route.state.canAccept(now, dayKey)) {
                lastFailure = lastFailure || { status: 429, message: `Key「${route.label}」在模型 ${base} 上的本地免费额度已达上限（RPM / TPM / RPD），请稍后重试或添加更多 Key。` };
                attemptLog.push({ key: route.label, status: 0, message: '本地额度已用尽，跳过' });
                continue;
            }

            route.keyRt.uses += 1;
            route.state.recordRequest(now, dayKey);

            let payload = buildUpstreamBody(stBody, { base, thinking });
            let response = null;
            const attemptStarted = Date.now();

            for (let pass = 0; pass < 2; pass += 1) {
                try {
                    response = await nativeFetch(endpoint, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${route.key.key}`,
                            'Accept': stream ? 'text/event-stream' : 'application/json',
                        },
                        body: JSON.stringify(payload),
                        signal: signal || undefined,
                    });
                } catch (error) {
                    if (signal?.aborted || isAbortError(error)) {
                        attemptLog.push({ key: route.label, status: 0, message: '请求已取消' });
                        throw abortError();
                    }
                    const message = `Gemini API 上游连接失败：${error instanceof Error ? error.message : String(error)}。请检查设备网络，或在内置网关的「网络」里填写可用的中转地址。`;
                    markRetryable(route, Date.now(), NETWORK_ERROR_COOLDOWN_MS, message);
                    attemptLog.push({ key: route.label, status: 0, message: truncate(message, 160) });
                    lastFailure = { status: 502, message };
                    response = null;
                    break;
                }

                if (response.ok) break;

                let raw = '';
                try { raw = await response.text(); } catch { raw = ''; }
                const message = upstreamErrorMessage(raw, response.status);
                attemptLog.push({ key: route.label, status: response.status, message: truncate(message, 160) });

                // 旧模型可能不认识 reasoning_effort：去掉后在同一 Key 上重试一次
                if (response.status === 400 && payload.reasoning_effort && pass === 0
                    && /reasoning_effort|unknown name|invalid json payload/i.test(`${raw} ${message}`)) {
                    payload = buildUpstreamBody(stBody, { base, thinking, dropReasoning: true });
                    continue;
                }

                if (response.status === 429 || response.status === 401 || response.status === 403
                    || response.status === 408 || response.status >= 500) {
                    markFailure(route, response.status, message, Date.now());
                    lastFailure = { status: response.status, message: `Gemini API：${message}` };
                    response = null;
                    break;
                }

                // 其他 4xx：不切换 Key，直接返回错误并记一条失败记录
                markFailure(route, response.status, message, Date.now());
                const elapsedMs = Date.now() - startedAt;
                pushRecord({
                    source,
                    model: parsed.requestId,
                    baseModel: base,
                    thinking: thinking || '',
                    channel: 'ai',
                    keyId: route.key.id,
                    keyLabel: route.label,
                    keyIndex: keys.findIndex((item) => item.id === route.key.id) + 1,
                    status: 'error',
                    httpStatus: response.status,
                    elapsedMs,
                    promptTokens: estimatedPrompt,
                    completionTokens: 0,
                    totalTokens: estimatedPrompt,
                    finishReason: '',
                    stream,
                    error: truncate(message, 300),
                    requestPreview,
                    responsePreview: '',
                    attempts: attemptLog,
                });
                return errorResponse(response.status, `Gemini API：${message}`, 'hxq_upstream_error');
            }

            if (!response) {
                if (signal?.aborted) throw abortError();
                continue;
            }

            markSuccess(route);
            attemptLog.push({ key: route.label, status: response.status, message: '成功' });
            const routeInfo = {
                parsed,
                base,
                thinking,
                route,
                keyIndex: keys.findIndex((item) => item.id === route.key.id) + 1,
                requestPreview,
                estimatedPrompt,
                startedAt,
                attemptStarted,
                attemptLog,
                source,
                stream,
            };

            if (stream) {
                return streamResponse(response, routeInfo, signal);
            }

            let json = null;
            let raw = '';
            try {
                raw = await response.text();
                json = raw ? JSON.parse(raw) : null;
            } catch {
                json = null;
            }
            if (!json || typeof json !== 'object') {
                return errorResponse(502, `Gemini API 返回了无法解析的响应：${truncate(raw, 160)}`, 'hxq_bad_response');
            }
            const choice = Array.isArray(json.choices) ? json.choices[0] : null;
            const content = normalizeMessageContent(choice?.message?.content);
            const usage = json.usage && typeof json.usage === 'object' ? json.usage : null;
            const promptTokens = Number.isFinite(Number(usage?.prompt_tokens)) ? Number(usage.prompt_tokens) : estimatedPrompt;
            const completionTokens = Number.isFinite(Number(usage?.completion_tokens))
                ? Number(usage.completion_tokens)
                : estimateTextTokens(content);
            const totalTokens = Number.isFinite(Number(usage?.total_tokens))
                ? Number(usage.total_tokens)
                : promptTokens + completionTokens;
            const nowDone = Date.now();
            route.state.recordTokens(nowDone, totalTokens);
            pushRecord({
                source,
                model: parsed.requestId,
                baseModel: base,
                thinking: thinking || '',
                channel: 'ai',
                keyId: route.key.id,
                keyLabel: route.label,
                keyIndex: routeInfo.keyIndex,
                status: 'ok',
                httpStatus: response.status,
                elapsedMs: nowDone - startedAt,
                promptTokens,
                completionTokens,
                totalTokens,
                finishReason: choice?.finish_reason ? String(choice.finish_reason) : '',
                stream: false,
                error: '',
                requestPreview,
                responsePreview: truncate(content, 200),
                attempts: attemptLog,
            });
            return jsonResponse(json, 200);
        }

        if (signal?.aborted) throw abortError();

        const message = lastFailure?.message || 'Gemini API 免费层上游请求失败：所有 Key 都不可用。';
        pushRecord({
            source,
            model: parsed.requestId,
            baseModel: base,
            thinking: thinking || '',
            channel: 'ai',
            keyId: '',
            keyLabel: '',
            keyIndex: 0,
            status: 'error',
            httpStatus: lastFailure?.status || 502,
            elapsedMs: Date.now() - startedAt,
            promptTokens: estimatedPrompt,
            completionTokens: 0,
            totalTokens: 0,
            finishReason: '',
            stream,
            error: truncate(message, 300),
            requestPreview,
            responsePreview: '',
            attempts: attemptLog,
        });
        return errorResponse(lastFailure?.status || 502, message, 'hxq_all_keys_failed');
    }

    function streamResponse(response, info, signal) {
        const { route, parsed, base, thinking, requestPreview, estimatedPrompt, startedAt, source, attemptLog } = info;
        const contentType = response.headers?.get?.('content-type') || 'text/event-stream';
        const reader = response.body?.getReader ? response.body.getReader() : null;

        if (!reader) {
            return errorResponse(502, 'Gemini API 返回了空的流式响应。', 'hxq_empty_stream');
        }

        const accumulator = new SseAccumulator();
        let finalized = false;

        const finalize = (status, errorMessage = '') => {
            if (finalized) return;
            finalized = true;
            accumulator.finish();
            const usage = accumulator.usage;
            const promptTokens = Number.isFinite(Number(usage?.prompt_tokens)) ? Number(usage.prompt_tokens) : estimatedPrompt;
            const completionTokens = Number.isFinite(Number(usage?.completion_tokens))
                ? Number(usage.completion_tokens)
                : estimateTextTokens(accumulator.content);
            const totalTokens = Number.isFinite(Number(usage?.total_tokens))
                ? Number(usage.total_tokens)
                : promptTokens + completionTokens;
            const nowDone = Date.now();
            route.state.recordTokens(nowDone, totalTokens);
            pushRecord({
                source,
                model: parsed.requestId,
                baseModel: base,
                thinking: thinking || '',
                channel: 'ai',
                keyId: route.key.id,
                keyLabel: route.label,
                keyIndex: info.keyIndex,
                status,
                httpStatus: 200,
                elapsedMs: nowDone - startedAt,
                promptTokens,
                completionTokens,
                totalTokens,
                finishReason: accumulator.finishReason,
                stream: true,
                error: truncate(errorMessage || accumulator.streamError, 300),
                requestPreview,
                responsePreview: truncate(accumulator.content, 200),
                attempts: attemptLog,
            });
        };

        const stream = new ReadableStream({
            async pull(controller) {
                try {
                    const { done, value } = await reader.read();
                    if (done) {
                        finalize(signal?.aborted ? 'cancelled' : 'ok');
                        controller.close();
                        return;
                    }
                    controller.enqueue(value);
                    accumulator.push(value);
                } catch (error) {
                    if (signal?.aborted || isAbortError(error)) {
                        try { await reader.cancel(); } catch { /* 忽略 */ }
                        finalize('cancelled');
                        try { controller.close(); } catch { /* 忽略 */ }
                        return;
                    }
                    finalize('error', `流式响应中断：${error instanceof Error ? error.message : String(error)}`);
                    try { controller.error(error); } catch { /* 忽略 */ }
                }
            },
            cancel(reason) {
                try { reader.cancel(reason).catch(() => {}); } catch { /* 忽略 */ }
                finalize('cancelled');
            },
        });

        return new Response(stream, {
            status: 200,
            headers: {
                'Content-Type': contentType.includes('event-stream') ? 'text/event-stream; charset=utf-8' : contentType,
                'Cache-Control': 'no-cache',
            },
        });
    }

    async function handleGenerate(stBody, init = {}) {
        return runGenerate(stBody, { signal: init?.signal || null, source: 'chat' });
    }

    function handleStatus() {
        const models = aiModelCatalog().map((item) => ({
            id: item.id,
            object: 'model',
            created: 0,
            owned_by: 'huixingqiao',
        }));
        return jsonResponse({ object: 'list', data: models }, 200);
    }

    /* ------------------------------------------------------------ fetch 拦截 */

    function parseBodyText(init, input) {
        if (init && typeof init.body === 'string') return init.body;
        if (input && typeof input === 'object' && typeof input.clone === 'function' && typeof input.text === 'function') {
            return null; // Request 对象不支持同步读取，忽略拦截
        }
        return null;
    }

    async function routeFetch(input, init, next) {
        try {
            const rawUrl = typeof input === 'string' ? input : (input && typeof input === 'object' && 'url' in input ? input.url : String(input));
            const url = String(rawUrl || '');
            const isStatus = /\/api\/backends\/chat-completions\/status(?:$|\?)/.test(url);
            const isGenerate = /\/api\/backends\/chat-completions\/generate(?:$|\?)/.test(url);
            if (!isStatus && !isGenerate) return next(input, init);

            const text = parseBodyText(init, input);
            if (typeof text !== 'string' || !text) return next(input, init);
            let body;
            try { body = JSON.parse(text); } catch { return next(input, init); }
            if (!body || body.chat_completion_source !== 'custom') return next(input, init);
            if (!isInternalBaseUrl(body.custom_url)) return next(input, init);

            if (isStatus) {
                return handleStatus(body);
            }
            return await handleGenerate(body, init || {});
        } catch (error) {
            if (isAbortError(error)) throw error;
            console.warn('[汇星桥] 内置网关处理请求失败：', error);
            const message = `内置网关处理请求时出错：${error instanceof Error ? error.message : String(error)}`;
            return errorResponse(500, message, 'hxq_internal_error');
        }
    }

    function installFetch() {
        if (patched) return;
        if (typeof globalThis.fetch !== 'function') return;
        savedFetch = globalThis.fetch;
        const original = savedFetch;
        const patchedFetch = function (input, init) {
            return routeFetch(input, init, original.bind(globalThis));
        };
        try { patchedFetch.__hxqPatched = true; } catch { /* 忽略 */ }
        globalThis.fetch = patchedFetch;
        patched = true;
    }

    function uninstallFetch() {
        if (!patched) return;
        try {
            if (globalThis.fetch?.__hxqPatched) globalThis.fetch = savedFetch;
        } catch { /* 忽略 */ }
        patched = false;
        savedFetch = null;
    }

    /* ------------------------------------------------------------ 探测 / 测试 */

    async function testKey(key) {
        const value = String(key || '').trim();
        if (!value) return { ok: false, status: 0, elapsed: 0, modelsCount: 0, message: 'Key 为空。' };
        const started = Date.now();
        const baseUrl = upstreamBase();
        try {
            const response = await nativeFetch(`${baseUrl}/models`, {
                method: 'GET',
                headers: { 'x-goog-api-key': value, 'Accept': 'application/json' },
            });
            const elapsed = Date.now() - started;
            let raw = '';
            try { raw = await response.text(); } catch { raw = ''; }
            if (!response.ok) {
                const message = upstreamErrorMessage(raw, response.status);
                return { ok: false, status: response.status, elapsed, modelsCount: 0, message };
            }
            let count = 0;
            try {
                const json = JSON.parse(raw);
                count = Array.isArray(json?.models) ? json.models.length : 0;
            } catch { count = 0; }
            return { ok: true, status: response.status, elapsed, modelsCount: count, message: `Key 可用${count ? ` · 模型目录 ${count} 个` : ''}` };
        } catch (error) {
            return {
                ok: false,
                status: 0,
                elapsed: Date.now() - started,
                modelsCount: 0,
                message: `连接失败：${error instanceof Error ? error.message : String(error)}`,
            };
        }
    }

    async function testUpstream() {
        const baseUrl = upstreamBase();
        const started = Date.now();
        try {
            const response = await nativeFetch(`${baseUrl}/models`, { method: 'GET', headers: { 'Accept': 'application/json' } });
            const elapsed = Date.now() - started;
            // 没有 Key 时官方返回 401/403 属正常：说明地址可达
            if (response.status < 500) {
                return {
                    ok: true,
                    status: response.status,
                    elapsed,
                    message: response.status === 200
                        ? `地址可达（HTTP 200）· ${elapsed} ms`
                        : `地址可达（HTTP ${response.status}，未带 Key 属正常）· ${elapsed} ms`,
                };
            }
            return { ok: false, status: response.status, elapsed, message: `上游返回 HTTP ${response.status}，请检查中转地址。` };
        } catch (error) {
            return {
                ok: false,
                status: 0,
                elapsed: Date.now() - started,
                message: `无法连接：${error instanceof Error ? error.message : String(error)}。请检查网络或中转地址；自建反代要返回 CORS 响应头（Access-Control-Allow-Origin）才能在浏览器里使用，模板见「网络」页。`,
            };
        }
    }

    async function testChat({ model = '', signal = null } = {}) {
        const settings = getSettings();
        const catalog = aiModelCatalog();
        let target = String(model || '').trim();
        if (!target) {
            target = parseAiModel(settings?.model) ? settings.model : catalog[0].id;
        }
        const body = {
            model: target,
            messages: [{ role: 'user', content: '请只回复四个字：汇星桥通。' }],
            max_tokens: 32,
            max_completion_tokens: 32,
            temperature: 0,
            stream: false,
        };
        const started = Date.now();
        try {
            const response = await runGenerate(body, { signal, source: 'test' });
            const elapsed = Date.now() - started;
            let raw = '';
            try { raw = await response.text(); } catch { raw = ''; }
            let payload = null;
            try { payload = raw ? JSON.parse(raw) : null; } catch { payload = null; }
            if (!response.ok || !payload || payload.error) {
                const message = response.status === 503 && payload?.error?.message
                    ? payload.error.message
                    : extractErrorMessage(payload, response.status);
                return { ok: false, status: response.status, elapsed, model: target, message };
            }
            const choice = Array.isArray(payload.choices) ? payload.choices[0] : null;
            const content = normalizeMessageContent(choice?.message?.content);
            return {
                ok: true,
                status: response.status,
                elapsed,
                model: payload.model || target,
                content,
                finishReason: choice?.finish_reason || '',
                usage: payload.usage || null,
                message: content ? '' : '上游返回了空内容。',
            };
        } catch (error) {
            return {
                ok: false,
                status: 0,
                elapsed: Date.now() - started,
                model: target,
                message: error instanceof Error ? error.message : String(error),
            };
        }
    }

    /* ------------------------------------------------------------ 状态视图 */

    function getKeyStatuses(now = Date.now()) {
        const settings = getSettings();
        const keys = Array.isArray(settings?.internal?.keys) ? settings.internal.keys : [];
        const dayKey = quotaDayKey(now);
        return keys.map((key, index) => {
            const keyRt = keyRuntime.get(key.id) || { cooldownUntil: 0, lastError: '', uses: 0, errors: 0 };
            const routes = [];
            for (const [id, state] of routeRuntime.entries()) {
                if (!id.startsWith(`${key.id}|`)) continue;
                const base = id.slice(key.id.length + 1);
                const quota = geminiQuotaFor(base);
                routes.push({
                    model: `ai-${base}`,
                    cooling: state.cooldownUntil > now,
                    cooldownUntil: state.cooldownUntil,
                    usedInWindow: state.usedInWindow(now),
                    limit: state.limit,
                    cap: quota.rpm,
                    tokensInWindow: state.tokensInWindow(now),
                    tpm: quota.tpm,
                    dayRemaining: state.dayRemaining(dayKey),
                    totalDay: quota.rpd,
                    lastError: state.lastError || '',
                });
            }
            routes.sort((a, b) => a.model.localeCompare(b.model));
            return {
                id: key.id,
                label: key.label || `密钥${index + 1}`,
                masked: maskKeyLocal(key.key),
                enabled: key.enabled !== false,
                cooling: keyRt.cooldownUntil > now,
                cooldownUntil: keyRt.cooldownUntil,
                uses: keyRt.uses || 0,
                errors: keyRt.errors || 0,
                lastError: keyRt.lastError || '',
                routes,
            };
        });
    }

    function maskKeyLocal(key) {
        const value = String(key || '');
        if (!value) return '';
        if (value.length <= 8) return `${value.slice(0, 2)}••••`;
        if (value.length <= 14) return `${value.slice(0, 4)}••••${value.slice(-2)}`;
        return `${value.slice(0, 6)}••••••${value.slice(-4)}`;
    }

    function getStats(now = Date.now()) {
        const settings = getSettings();
        const keys = Array.isArray(settings?.internal?.keys) ? settings.internal.keys : [];
        const enabled = keys.filter((item) => item.enabled !== false && String(item.key || '').trim());
        const cooling = enabled.filter((item) => (keyRuntime.get(item.id)?.cooldownUntil || 0) > now).length;
        const today = localDayKey(now);
        let requests = 0;
        let errors = 0;
        let tokens = 0;
        let lastAt = 0;
        try {
            const records = loadRecords();
            for (const record of records) {
                if (!record || localDayKey(record.time) !== today) continue;
                requests += 1;
                if (record.status !== 'ok') errors += 1;
                tokens += Number(record.totalTokens) || 0;
                if (record.time > lastAt) lastAt = record.time;
            }
        } catch { /* 忽略 */ }
        return {
            running: settings?.internal?.running !== false,
            keysTotal: keys.length,
            keysEnabled: enabled.length,
            keysCooling: cooling,
            todayRequests: requests,
            todayErrors: errors,
            todaySuccessRate: requests ? Math.round(((requests - errors) / requests) * 100) : null,
            todayTokens: tokens,
            lastRequestAt: lastAt || null,
            patched,
        };
    }

    return {
        installFetch,
        uninstallFetch,
        isInstalled: () => patched,
        handleGenerate,
        handleStatus,
        testKey,
        testUpstream,
        testChat,
        getKeyStatuses,
        getStats,
        // 供测试与诊断使用
        __internal: { orderedRoutes, routeStateOf, keyRtOf, quotaDayKey, upstreamBase },
    };
}
