/**
 * 汇星桥 · SillyTavern 扩展入口
 *
 * 职责：
 * 1. 酒馆 1.20.0+：通过 Custom Providers API 注册原生 Provider「汇星桥」。
 * 2. 更老的酒馆（没有 Custom Providers API）：自动降级为兼容模式，一键把网关参数写入
 *    内置的 Custom (OpenAI-compatible) 连接，并继续提供管理面板与思考等级。
 * 3. 在「扩展」设置面板挂载汇星桥管理面板：地址、检测、接入、临时密钥验证、模型目录、
 *    默认模型、思考等级、测试对话、诊断信息。
 * 4. 无论原生还是兼容模式，都通过 CHAT_COMPLETION_SETTINGS_READY 为请求追加思考后缀。
 */

import {
    DEFAULT_BASE_URL,
    EXCLUDE_BODY_YAML,
    THINKING_SUFFIXES,
    VERSION,
    clampModel,
    displayUrl,
    formatMs,
    normalizeBaseUrl,
    withThinkingSuffix,
} from './lib/config.js';
import { probeGateway, testChatCompletion } from './lib/gateway.js';
import { getNativeApi, registerNativeProvider, updateNativeProvider } from './lib/native.js';
import {
    applyCompatConnection,
    applyModelToConnection,
    copyToClipboard,
    fillCustomUrl,
    focusCustomKey,
    getContext,
    isCompatConnectionActive,
    notify,
    openApiPanel,
    readConnectionInfo,
    readSettings,
    saveSettings,
    selectNativeConnection,
} from './lib/st-bridge.js';
import { createUi } from './lib/ui.js';

let ui = null;

const state = {
    mode: 'idle', // idle | native | compat
    nativeError: '',
    registration: null,
    listeners: [],
    activated: false,
    mountingTimer: null,
    busy: {
        probe: false,
        models: false,
        test: false,
        saving: false,
        select: false,
        compat: false,
    },
    lastProbe: null,
    keyStatus: { tone: 'idle', text: '尚未检测' },
    models: [],
    modelsVersion: 0,
    testResult: null,
    testVersion: 0,
    addressError: '',
    ephemeralKey: '',
    nativeSelected: false,
    compatSelected: false,
    autoProbed: false,
};

function refresh() {
    try {
        ui?.update();
    } catch (error) {
        console.warn('[汇星桥] 刷新面板失败：', error);
    }
}

function updateSelectionFlags() {
    const ctx = getContext();
    let activeId = null;
    try {
        activeId = ctx?.customProviders?.active?.() ?? null;
    } catch {
        activeId = null;
    }
    state.nativeSelected = state.mode === 'native'
        && Boolean(state.registration)
        && activeId === state.registration.id;
    state.compatSelected = state.mode === 'compat'
        && isCompatConnectionActive(readSettings(ctx).baseUrl);
}

/* ------------------------------------------------------------------ 设置操作 */

/**
 * 校验并保存网关地址，同时更新 Provider 默认值与正在使用中的连接。
 * @param {string} raw
 * @param {{ notifyUser?: boolean }} [options]
 */
function applyAddress(raw, { notifyUser = true } = {}) {
    state.addressError = '';
    const normalized = normalizeBaseUrl(raw);
    if (!normalized.ok) {
        state.addressError = normalized.error;
        refresh();
        return normalized;
    }

    const ctx = getContext();
    const settings = readSettings(ctx);
    const previous = settings.baseUrl;
    const changed = normalized.url !== previous;
    const wasNativeActive = state.mode === 'native' && state.nativeSelected;
    const wasCompatActive = state.mode === 'compat' && isCompatConnectionActive(previous);

    settings.baseUrl = normalized.url;
    saveSettings(ctx);

    let warning = '';
    if (state.mode === 'native' && state.registration) {
        try {
            updateNativeProvider(state.registration, settings);
        } catch (error) {
            warning = error instanceof Error ? error.message : String(error);
            console.warn('[汇星桥] 更新 Provider 默认值失败：', error);
        }
    }

    if (changed) {
        state.lastProbe = null;
        state.models = [];
        state.modelsVersion += 1;
        state.keyStatus = { tone: 'idle', text: '地址已变更，请重新检测。' };
        if (wasNativeActive || wasCompatActive) {
            // 通过官方输入框事件写入，让酒馆自行完成密钥与端点绑定关系的校验/重绑。
            fillCustomUrl(normalized.url);
            warning = warning || '当前连接正在使用新地址，请在 API 连接里重新选择密钥并点击 Connect。';
        }
    }

    updateSelectionFlags();
    refresh();

    if (notifyUser) {
        if (warning) notify(`地址已保存（${displayUrl(normalized.url)}）；${warning}`, 'warning');
        else if (changed) notify(`地址已保存：${displayUrl(normalized.url)}`, 'success');
        else notify('地址未变化。', 'info');
    }
    return normalized;
}

function saveAddressFromInput() {
    const input = document.getElementById('hxq-url-input');
    const raw = input ? input.value : readSettings().baseUrl;
    applyAddress(raw);
}

function setThinking(level) {
    const normalized = typeof level === 'string' ? level.trim().toLowerCase() : '';
    const settings = readSettings();
    settings.thinking = THINKING_SUFFIXES.includes(`-${normalized}`) ? normalized : '';
    saveSettings();
    updateSelectionFlags();
    refresh();
}

function setFavoriteModel(model) {
    const id = clampModel(model);
    if (!id) return;
    const ctx = getContext();
    const settings = readSettings(ctx);
    settings.model = id;
    saveSettings(ctx);

    if (state.mode === 'native' && state.registration) {
        try {
            updateNativeProvider(state.registration, settings);
        } catch (error) {
            console.warn('[汇星桥] 更新默认模型失败：', error);
        }
    }
    updateSelectionFlags();
    if (state.nativeSelected || isCompatConnectionActive(settings.baseUrl)) {
        applyModelToConnection(id);
    }
    state.modelsVersion += 1; // 让模型 chip 高亮刷新
    refresh();
    notify(`默认模型已设为：${id}`, 'success');
}

function setEphemeralKey(value) {
    state.ephemeralKey = typeof value === 'string' ? value : '';
}

function refreshKeyStatus(text, tone = 'idle') {
    state.keyStatus = { tone, text };
    refresh();
}

/* ------------------------------------------------------------------ 网关探测 */

async function doProbe({ silent = false, fromModelsButton = false } = {}) {
    if (state.busy.probe || state.busy.models) return;

    const input = document.getElementById('hxq-url-input');
    const raw = input ? input.value : readSettings().baseUrl;
    const normalized = normalizeBaseUrl(raw);
    if (!normalized.ok) {
        state.addressError = normalized.error;
        refresh();
        if (!silent) notify(normalized.error, 'error');
        return;
    }

    const settings = readSettings();
    if (normalized.url !== settings.baseUrl) {
        const saved = applyAddress(normalized.url, { notifyUser: false });
        if (!saved.ok) return;
    } else {
        state.addressError = '';
    }

    state.busy.probe = true;
    if (fromModelsButton) state.busy.models = true;
    refresh();

    const key = state.ephemeralKey.trim();
    const result = await probeGateway(settings.baseUrl, { apiKey: key });

    state.busy.probe = false;
    state.busy.models = false;
    state.lastProbe = result;

    if (result.ok) {
        state.models = result.models;
        state.modelsVersion += 1;
        state.keyStatus = {
            tone: 'ok',
            text: `${key ? '密钥有效' : '网关在线'} · 发现 ${result.models.length} 个模型${result.elapsed ? ` · ${formatMs(result.elapsed)}` : ''}。`,
        };
    } else if (result.needsKey) {
        state.keyStatus = {
            tone: key ? 'error' : 'warn',
            text: key ? result.message : '网关在线，需要本地 API Key：请粘贴到上方输入框后再检测。',
        };
    } else {
        state.keyStatus = {
            tone: result.status && result.status >= 400 && result.status < 500 ? 'warn' : 'error',
            text: result.message,
        };
    }

    updateSelectionFlags();
    refresh();

    if (!silent) {
        const tone = result.ok ? 'success' : result.needsKey && !key ? 'warning' : 'error';
        notify(result.ok && fromModelsButton ? `已拉取 ${result.models.length} 个模型。` : result.message, tone);
    }
}

/* ------------------------------------------------------------------ 测试对话 */

function resolveTestModel() {
    const settings = readSettings();
    if (settings.model) return settings.model;
    if (Array.isArray(state.models) && state.models.length) return state.models[0];

    const select = document.getElementById('model_custom_select');
    if (select && typeof select.value === 'string' && select.value && select.value !== 'None') return select.value;
    const input = document.getElementById('custom_model_id');
    if (input && typeof input.value === 'string' && input.value.trim()) return input.value.trim();

    const info = readConnectionInfo();
    return typeof info.customModel === 'string' ? info.customModel.trim() : '';
}

async function runTest() {
    if (state.busy.test) return;

    const input = document.getElementById('hxq-url-input');
    if (input) {
        const normalized = normalizeBaseUrl(input.value);
        if (normalized.ok && normalized.url !== readSettings().baseUrl) {
            const saved = applyAddress(normalized.url, { notifyUser: false });
            if (!saved.ok) return;
        }
    }

    const settings = readSettings();
    const key = state.ephemeralKey.trim();
    const baseModel = resolveTestModel();

    if (!baseModel) {
        state.testResult = {
            ok: false,
            elapsed: 0,
            message: '还没有可用模型：请先填入密钥并拉取模型目录，或在酒馆的模型下拉框选择模型。',
        };
        state.testVersion += 1;
        refresh();
        return;
    }
    if (!key && state.lastProbe?.ok !== true) {
        state.testResult = {
            ok: false,
            elapsed: 0,
            model: baseModel,
            message: '请先在上方填入本地 API Key 并点击「检测」；若网关未启用密钥（仅本机回环），先检测通过后也可直接测试。',
        };
        state.testVersion += 1;
        refresh();
        return;
    }

    const model = withThinkingSuffix(baseModel, settings.thinking);
    state.busy.test = true;
    refresh();

    const result = await testChatCompletion(settings.baseUrl, key, model);

    state.busy.test = false;
    state.testResult = result;
    state.testVersion += 1;
    refresh();

    if (result.ok) notify(`测试成功（${formatMs(result.elapsed)}）。`, 'success');
    else notify(`测试失败：${result.message}`, 'error');
}

/* ------------------------------------------------------------------ 接入操作 */

async function selectNative() {
    if (state.mode !== 'native' || !state.registration || state.busy.select) return;
    state.busy.select = true;
    refresh();
    try {
        await selectNativeConnection(state.registration.id);
        updateSelectionFlags();
        notify('已选中「汇星桥」，请在 API 连接页粘贴本地 API Key 并点击 Connect。', 'success');
    } catch (error) {
        console.error('[汇星桥] 自动选中失败：', error);
        notify(`自动选中失败：${error instanceof Error ? error.message : error}。请在 API 连接 → Chat Completion Source 里手动选择「汇星桥」。`, 'error');
    } finally {
        state.busy.select = false;
        updateSelectionFlags();
        refresh();
        ui?.renderSlot();
    }
}

async function applyCompat() {
    if (state.mode !== 'compat' || state.busy.compat) return;

    const input = document.getElementById('hxq-url-input');
    if (input) {
        const saved = applyAddress(input.value, { notifyUser: false });
        if (!saved.ok) {
            notify(saved.error, 'error');
            return;
        }
    }

    state.busy.compat = true;
    refresh();
    try {
        const settings = readSettings();
        const result = await applyCompatConnection({
            baseUrl: settings.baseUrl,
            excludeBody: EXCLUDE_BODY_YAML,
            model: settings.model,
        });
        if (!result.ok) throw new Error(result.error || '写入失败');
        updateSelectionFlags();
        notify('已写入内置 Custom 连接：请粘贴本地 API Key 并点击 Connect。', 'success');
    } catch (error) {
        console.error('[汇星桥] 写入 Custom 连接失败：', error);
        notify(`写入 Custom 连接失败：${error instanceof Error ? error.message : error}。请手动在「API 连接 → Custom」里填写网关地址。`, 'error');
    } finally {
        state.busy.compat = false;
        updateSelectionFlags();
        refresh();
    }
}

/* ------------------------------------------------------------------ 诊断信息 */

function getDiagnosticsText() {
    const ctx = getContext();
    const settings = readSettings(ctx);
    const conn = readConnectionInfo(ctx);
    const probe = state.lastProbe;
    const test = state.testResult;
    const info = {
        extension: { name: '汇星桥', version: VERSION },
        mode: state.mode,
        native: {
            available: Boolean(getNativeApi(ctx)),
            apiVersion: ctx?.customProviders?.apiVersion ?? null,
            registrationId: state.registration?.id ?? null,
            error: state.nativeError || null,
        },
        storage: {
            baseUrl: settings.baseUrl,
            thinking: settings.thinking || '(默认)',
            favoriteModel: settings.model || '(未选择)',
        },
        connection: {
            mainApi: conn.mainApi || null,
            source: conn.source || null,
            activeProviderId: conn.activeProviderId || null,
            customUrl: conn.customUrl ? displayUrl(conn.customUrl) : null,
            customModel: conn.customModel || null,
        },
        probe: probe
            ? {
                ok: probe.ok,
                status: probe.status || null,
                elapsedMs: probe.elapsed ?? null,
                modelCount: Array.isArray(probe.models) ? probe.models.length : state.models.length,
                message: probe.message || null,
            }
            : null,
        key: {
            enteredInPanel: Boolean(state.ephemeralKey.trim()),
            status: state.keyStatus?.text || null,
        },
        test: test
            ? {
                ok: test.ok,
                status: test.status ?? null,
                elapsedMs: test.elapsed ?? null,
                model: test.model || null,
                message: test.ok ? '(成功)' : test.message || null,
            }
            : null,
        page: {
            protocol: typeof location !== 'undefined' ? location.protocol : null,
            host: typeof location !== 'undefined' ? location.host : null,
            mixedContentRisk: typeof location !== 'undefined' && location.protocol === 'https:' && /^http:\/\//i.test(settings.baseUrl),
        },
        eventsBound: state.listeners.map(([event]) => event),
    };
    return JSON.stringify(info, null, 2);
}

async function copyDiagnostics() {
    const ok = await copyToClipboard(getDiagnosticsText());
    notify(ok ? '诊断信息已复制到剪贴板。' : '复制失败，请展开诊断信息手动选择文本。', ok ? 'success' : 'warning');
}

/* ------------------------------------------------------------------ 酒馆事件 */

function onConnectionEvent() {
    updateSelectionFlags();
    ui?.renderSlot();
    refresh();
}

function onRequestReady(request, requestContext) {
    try {
        if (!request || typeof request !== 'object' || typeof request.model !== 'string' || !request.model) return;
        const settings = readSettings();
        if (!settings.thinking) return;

        const ctx = getContext();
        if (state.mode === 'native') {
            const expected = state.registration?.id;
            if (!expected) return;
            let providerId = requestContext?.customProviderId;
            if (!providerId) {
                try {
                    providerId = ctx?.customProviders?.active?.() ?? null;
                } catch {
                    providerId = null;
                }
            }
            if (providerId !== expected) return;
        } else {
            const info = readConnectionInfo(ctx);
            if (info.source !== 'custom') return;
            const normalized = normalizeBaseUrl(info.customUrl || '');
            if (!normalized.ok || normalized.url !== settings.baseUrl) return;
        }

        request.model = withThinkingSuffix(request.model, settings.thinking);
    } catch (error) {
        console.warn('[汇星桥] 调整请求思考等级失败：', error);
    }
}

function bindEvents(ctx) {
    const source = ctx?.eventSource;
    const types = ctx?.eventTypes || ctx?.event_types;
    if (!source || typeof source.on !== 'function' || !types) return;

    const specs = [
        [types.CHAT_COMPLETION_SETTINGS_READY, onRequestReady],
        [types.CUSTOM_CONNECTION_CHANGED, onConnectionEvent],
        [types.CHATCOMPLETION_SOURCE_CHANGED, onConnectionEvent],
        [types.CUSTOM_PROVIDER_REGISTRY_CHANGED, onConnectionEvent],
    ];
    for (const [event, handler] of specs) {
        if (!event) continue;
        try {
            source.on(event, handler);
            state.listeners.push([event, handler]);
        } catch (error) {
            console.warn(`[汇星桥] 绑定事件 ${event} 失败：`, error);
        }
    }
}

function unbindEvents(ctx = getContext()) {
    const source = ctx?.eventSource;
    const listeners = state.listeners;
    state.listeners = [];
    if (!source) return;
    const off = typeof source.removeListener === 'function'
        ? source.removeListener.bind(source)
        : typeof source.off === 'function'
            ? source.off.bind(source)
            : null;
    if (!off) return;
    for (const [event, handler] of listeners) {
        try {
            off(event, handler);
        } catch { /* 忽略 */ }
    }
}

/* ------------------------------------------------------------------ 生命周期 */

function controllerApi() {
    return {
        getState: () => state,
        getContext,
        settings: () => readSettings(),
        applyAddress,
        saveAddressFromInput,
        setThinking,
        setFavoriteModel,
        resolveTestModel,
        setEphemeralKey,
        refreshKeyStatus,
        probeFromInput: (options = {}) => doProbe({ silent: Boolean(options.silent), fromModelsButton: false }),
        fetchModels: () => doProbe({ silent: false, fromModelsButton: true }),
        runTest,
        selectNative,
        applyCompat,
        openApiPanel: () => {
            const opened = openApiPanel();
            focusCustomKey(360);
            if (!opened) notify('没有找到 API 连接面板，请手动打开「API 连接」。', 'warning');
        },
        openDrawer: () => ui?.openDrawer(),
        copyDiagnostics,
        getDiagnosticsText,
    };
}

const controller = controllerApi();

function activate() {
    if (state.activated) {
        updateSelectionFlags();
        ui?.renderSlot();
        refresh();
        return;
    }

    const ctx = getContext();
    const settings = readSettings(ctx);

    state.nativeError = '';
    state.registration = null;
    state.listeners = [];
    state.activated = false;

    // 1) 尝试原生 Provider；任何失败都降级为兼容模式，绝不让激活流程抛错。
    const providers = getNativeApi(ctx);
    if (providers) {
        try {
            state.registration = registerNativeProvider(ctx, settings);
            state.mode = 'native';
        } catch (error) {
            console.error('[汇星桥] 原生 Provider 注册失败，改用兼容模式：', error);
            state.nativeError = error instanceof Error ? error.message : String(error);
            state.registration = null;
            state.mode = 'compat';
        }
    } else {
        const apiVersion = ctx?.customProviders?.apiVersion;
        if (apiVersion !== undefined && apiVersion !== 1) {
            state.nativeError = `Custom Providers API 版本 ${apiVersion} 不受支持`;
        }
        state.mode = 'compat';
    }

    // 2) 绑定事件
    bindEvents(ctx);

    // 3) 挂载界面
    if (!ui) ui = createUi(controller);
    const mounted = ui.mountDrawer();
    if (state.mode === 'native') {
        updateSelectionFlags();
        ui.renderSlot();
    } else {
        state.compatSelected = isCompatConnectionActive(settings.baseUrl);
        state.nativeSelected = false;
    }
    state.activated = true;
    refresh();

    // 4) 容器如果还没渲染出来，短时间重试挂载（页面结构异常时兜底）
    if (!mounted && !state.mountingTimer) {
        let tries = 0;
        state.mountingTimer = setInterval(() => {
            tries += 1;
            if (!state.activated || tries > 20) {
                clearInterval(state.mountingTimer);
                state.mountingTimer = null;
                return;
            }
            if (ui?.mountDrawer()) {
                clearInterval(state.mountingTimer);
                state.mountingTimer = null;
            }
        }, 500);
    }
}

function deactivate() {
    if (state.mountingTimer) {
        clearInterval(state.mountingTimer);
        state.mountingTimer = null;
    }

    unbindEvents();

    // 结束任何挂起的 Provider 注册（官方钩子在 disable 时也会 suspend，unregister 幂等）
    try {
        state.registration?.unregister?.();
    } catch (error) {
        console.warn('[汇星桥] 注销 Provider 失败：', error);
    }
    state.registration = null;

    try {
        ui?.clearSlot();
        ui?.destroy();
    } catch (error) {
        console.warn('[汇星桥] 清理界面失败：', error);
    }
    ui = null;

    state.activated = false;
    state.mode = 'idle';
    state.nativeError = '';
    state.lastProbe = null;
    state.keyStatus = { tone: 'idle', text: '尚未检测' };
    state.models = [];
    state.modelsVersion += 1;
    state.testResult = null;
    state.testVersion += 1;
    state.addressError = '';
    state.ephemeralKey = '';
    state.nativeSelected = false;
    state.compatSelected = false;
    state.autoProbed = false;
    state.busy = { probe: false, models: false, test: false, saving: false, select: false, compat: false };
}

export function onActivate() {
    try {
        activate();
    } catch (error) {
        console.error('[汇星桥] 激活失败：', error);
    }
}

export function onDisable() {
    try {
        deactivate();
    } catch (error) {
        console.warn('[汇星桥] 停用失败：', error);
    }
}

// 便于在浏览器控制台与自动化测试里排查状态；不参与正常流程。
export const __debug = {
    state,
    controller,
    getSettings: () => readSettings(),
    defaultBaseUrl: DEFAULT_BASE_URL,
};
