/**
 * 汇星桥 · SillyTavern 扩展入口（v3）
 *
 * 能力总览：
 * 1. 内置网关（不需要 APK）：扩展在酒馆页面内拦截发往哨兵地址的
 *    /api/backends/chat-completions/{status,generate} 请求，由内置引擎直接调用
 *    Gemini API 免费 Key 池（ai- 渠道），实现多 Key 轮询、RPM/TPM/RPD 限额、冷却切换、
 *    思考等级、流式透传与调用记录；只要酒馆页面开着，网关就在运行（无需后台服务）。
 * 2. 外部网关（APK）：保留 v2 的全部能力，连接汇星桥 App 的本地服务，支持 pg-/ver-/rb- 渠道。
 * 3. 魔法棒菜单入口：在酒馆聊天输入框左下角的魔法棒菜单（#extensionsMenu）里加入「汇星桥」，
 *    打开全屏工作台（概览 / 密钥 / 模型 / 记录 / 网络 / 设置）。
 * 4. 悬浮窗：页面内可拖动的悬浮窗，可在工作台开关并调节大小与不透明度。
 * 5. 兼容旧版酒馆：没有 Custom Providers API 时自动使用内置 Custom 连接。
 */

import {
    AISTUDIO_KEY_URL,
    EXCLUDE_BODY_YAML,
    GEMINI_API_BASE,
    THINKING_SUFFIXES,
    VERSION,
    aiModelCatalog,
    displayUrl,
    extractApiKeysFromText,
    formatMs,
    isInternalBaseUrl,
    maskKey,
    normalizeBaseUrl,
    normalizeGeminiBase,
    parseAiModel,
    parseKeyLines,
    parseVertexModel,
    popupWindowFeatures,
    splitCredentialText,
    vertexModelCatalog,
    withThinkingSuffix,
} from './lib/config.js';
import { createEngine } from './lib/engine.js';
import { createFloating } from './lib/floating.js';
import { LOGO_SVG, dotClassFor, el } from './lib/dom.js';
import { getNativeApi, registerNativeProvider, targetBaseUrl, updateNativeProvider } from './lib/native.js';
import { probeGatewayViaSt, testChatViaSt } from './lib/st-proxy.js';
import {
    addKeysToSettings,
    addVertexKeysToSettings,
    clearRecords,
    findKey,
    findKeyEntry,
    loadRecords,
    readSettings,
    removeKeyFromSettings,
    saveSettings,
} from './lib/store.js';
import {
    applyCompatConnection,
    applyModelToConnection,
    copyToClipboard,
    fillCustomUrl,
    focusCustomKey,
    getContext,
    notify,
    openApiPanel,
    readConnectionInfo,
    selectNativeConnection,
    sleep,
} from './lib/st-bridge.js';
import { createUi } from './lib/ui.js';
import { createWorkbench } from './lib/workbench.js';

let ui = null;
let engine = null;
let workbench = null;
let floating = null;
let wandEntry = null;

const state = {
    mode: 'idle', // idle | native | compat
    nativeError: '',
    registration: null,
    listeners: [],
    activated: false,
    mountingTimer: null,
    tickTimer: null,
    tickCount: 0,
    busy: {
        probe: false,
        test: false,
        select: false,
        compat: false,
        toggling: false,
        saving: false,
        upstreamTest: false,
        testingAllKeys: false,
        keyTests: {},
    },
    lastProbe: null,
    testResult: null,
    keyTests: {},
    upstreamTest: null,
    ephemeralKey: '',
    externalModels: [],
    externalModelTiers: {},
    modelsVersion: 0,
    recordFilter: 'all',
    selectedRecordId: null,
    target: null,
    selected: false,
    connectedNative: false,
    version: 0,
    workbenchOpen: false,
};

function bump() {
    state.version += 1;
}

function refresh() {
    try { ui?.update(); } catch (error) { console.warn('[汇星桥] 刷新抽屉失败：', error); }
    try { workbench?.update(); } catch (error) { console.warn('[汇星桥] 刷新工作台失败：', error); }
    try { floating?.update(); } catch (error) { console.warn('[汇星桥] 刷新悬浮窗失败：', error); }
    try { updateWandDot(); } catch { /* 忽略 */ }
}

/* ------------------------------------------------------------------ 连接状态 */

function computeConnectionTarget(ctx = getContext()) {
    const settings = readSettings(ctx);
    const info = readConnectionInfo(ctx);
    if (info.source !== 'custom') return { target: null, info, settings };
    if (isInternalBaseUrl(info.customUrl || '')) return { target: 'internal', info, settings };
    const normalized = normalizeBaseUrl(info.customUrl || '');
    const base = normalizeBaseUrl(settings.baseUrl);
    if (normalized.ok && base.ok && normalized.url === base.url) return { target: 'external', info, settings };
    return { target: null, info, settings };
}

function updateSelectionFlags() {
    const ctx = getContext();
    const { target, info } = computeConnectionTarget(ctx);
    const activeId = info.activeProviderId;
    state.target = target;
    state.connectedNative = state.mode === 'native'
        && Boolean(state.registration)
        && activeId === state.registration.id;
    state.selected = state.mode === 'native'
        ? Boolean(state.connectedNative)
        : (state.mode === 'compat' && info.source === 'custom' && Boolean(target));
}

function isExternalConnectionActive(baseUrl) {
    const info = readConnectionInfo();
    if (info.source !== 'custom') return false;
    const normalized = normalizeBaseUrl(info.customUrl || '');
    const base = normalizeBaseUrl(baseUrl);
    return normalized.ok && base.ok && normalized.url === base.url;
}

/* ------------------------------------------------------------------ 设置操作 */

function saveAndRefresh({ notifyUser = false, message = '', tone = 'success' } = {}) {
    saveSettings();
    updateSelectionFlags();
    bump();
    refresh();
    if (notifyUser && message) notify(message, tone);
}

function syncProviderDefinition(settings = readSettings()) {
    if (state.mode === 'native' && state.registration) {
        try {
            updateNativeProvider(state.registration, settings);
        } catch (error) {
            console.warn('[汇星桥] 更新 Provider 定义失败：', error);
            return error instanceof Error ? error.message : String(error);
        }
    }
    return '';
}

/**
 * 校验并保存外部网关地址。
 * @returns {{ ok: true, url: string } | { ok: false, error: string }}
 */
function applyAddress(raw, { notifyUser = true } = {}) {
    const normalized = normalizeBaseUrl(raw);
    if (!normalized.ok) {
        if (notifyUser) notify(normalized.error, 'error');
        return normalized;
    }
    const ctx = getContext();
    const settings = readSettings(ctx);
    const previous = settings.baseUrl;
    const changed = normalized.url !== previous;
    const wasExternal = isExternalConnectionActive(previous);

    settings.baseUrl = normalized.url;
    saveSettings(ctx);

    let warning = '';
    if (changed) {
        state.lastProbe = null;
        state.externalModels = [];
        state.modelsVersion += 1;
        if (wasExternal) {
            fillCustomUrl(normalized.url);
            warning = '当前连接正在使用新地址，请在酒馆 API 连接页重新确认密钥并点击 Connect。';
        }
        if (state.mode === 'native' && state.registration && settings.gatewayMode === 'external') {
            warning = syncProviderDefinition(settings) || warning;
        }
    }
    updateSelectionFlags();
    bump();
    refresh();

    if (notifyUser) {
        if (warning) notify(`地址已保存（${displayUrl(normalized.url)}）；${warning}`, 'warning');
        else if (changed) notify(`地址已保存：${displayUrl(normalized.url)}`, 'success');
        else notify('地址未变化。', 'info');
    }
    return normalized;
}

function saveExternalAddress(raw) {
    return applyAddress(raw, { notifyUser: true });
}

function setUpstreamBase(raw) {
    const normalized = normalizeGeminiBase(raw);
    if (!normalized.ok) {
        notify(normalized.error, 'error');
        return normalized;
    }
    const settings = readSettings();
    const changed = settings.internal.upstreamBase !== normalized.url;
    settings.internal.upstreamBase = normalized.url;
    saveSettings();
    state.upstreamTest = null;
    if (changed) {
        bump();
        refresh();
        notify(normalized.url ? `Gemini 上游地址已保存：${displayUrl(normalized.url)}` : `已恢复默认 Gemini 上游地址：${displayUrl(GEMINI_API_BASE)}`, 'success');
    }
    return normalized;
}

async function probeUpstream() {
    if (state.busy.upstreamTest) return;
    state.busy.upstreamTest = true;
    bump();
    refresh();
    const result = await engine.testUpstream();
    state.busy.upstreamTest = false;
    state.upstreamTest = result;
    bump();
    refresh();
    notify(result.message, result.ok ? 'success' : 'error');
}

function setGatewayMode(mode) {
    if (mode !== 'internal' && mode !== 'external') return;
    const settings = readSettings();
    if (settings.gatewayMode === mode) return;
    settings.gatewayMode = mode;
    saveSettings();
    const warning = syncProviderDefinition(settings);
    updateSelectionFlags();
    const target = targetBaseUrl(settings);
    const connected = state.mode === 'native' ? state.connectedNative : (state.selected && state.target);
    if (connected) {
        fillCustomUrl(target);
        updateSelectionFlags();
    }
    bump();
    refresh();
    const label = mode === 'internal' ? '内置网关' : '外部网关（APK）';
    if (warning) {
        notify(`已切换到${label}，但更新 Provider 默认值失败：${warning}`, 'warning');
    } else if (connected) {
        notify(mode === 'internal'
            ? '已切换到内置网关，并更新了当前连接地址；无需在酒馆填写 API Key。'
            : '已切换到外部网关（APK），并更新了当前连接地址；请在酒馆 API 连接页填入 App 的本地 API Key 并 Connect。',
        mode === 'internal' ? 'success' : 'info');
    } else {
        notify(`已切换到${label}；点击「接入酒馆」完成连接。`, 'info');
    }
}

function setThinking(level) {
    const normalized = typeof level === 'string' ? level.trim().toLowerCase() : '';
    const settings = readSettings();
    settings.thinking = THINKING_SUFFIXES.includes(`-${normalized}`) ? normalized : '';
    saveAndRefresh();
}

function setFavoriteModel(model) {
    const id = String(model ?? '').trim().slice(0, 256);
    if (!id) return;
    const ctx = getContext();
    const settings = readSettings(ctx);
    settings.model = id;
    saveSettings(ctx);
    const warning = syncProviderDefinition(settings);
    updateSelectionFlags();
    if (state.mode === 'native' ? state.connectedNative : state.selected) {
        applyModelToConnection(id);
    }
    bump();
    refresh();
    notify(warning
        ? `默认模型已设为：${id}（但更新 Provider 默认值失败：${warning}）`
        : `默认模型已设为：${id}`, warning ? 'warning' : 'success');
}

function toggleGateway() {
    if (state.busy.toggling) return;
    const settings = readSettings();
    settings.internal.running = settings.internal.running === false;
    saveSettings();
    bump();
    refresh();
    if (settings.internal.running) {
        const count = settings.internal.keys.filter((key) => key.enabled !== false && key.key).length
            + (settings.internal.vertexKeys || []).filter((key) => key.enabled !== false && key.key).length;
        notify(count ? `内置网关已启动（${count} 个 Key 可用）。` : '内置网关已启动，但还没有添加 Key：请到「密钥」里添加 Gemini API Key（AIza…）或 Vertex Express Key（AQ.…）。',
            count ? 'success' : 'warning');
    } else {
        notify('内置网关已停止：酒馆的新请求会收到「网关已停止」提示。', 'info');
    }
}

/* ------------------------------------------------------------------ Key 管理 */

async function testSingleKey(id, { silent = false } = {}) {
    const settings = readSettings();
    const found = findKeyEntry(settings, id);
    if (!found) return null;
    const { entry, channel } = found;
    if (state.busy.keyTests[id]) return null;
    state.busy.keyTests[id] = true;
    bump();
    refresh();
    const result = await engine.testKey(entry.key, channel);
    delete state.busy.keyTests[id];
    state.keyTests[id] = result;
    bump();
    refresh();
    if (!silent) {
        const prefix = channel === 'ver' ? 'Vertex ' : '';
        notify(result.ok ? `${prefix}${entry.label}：${result.message}` : `${prefix}${entry.label} 不可用：${result.message}`, result.ok ? 'success' : 'error');
    }
    return result;
}

function testKey(id) {
    return testSingleKey(id, { silent: false });
}

function allEnabledKeys(settings) {
    const ai = (settings.internal.keys || []).filter((key) => key.enabled !== false && key.key);
    const ver = (settings.internal.vertexKeys || []).filter((key) => key.enabled !== false && key.key);
    return [...ai, ...ver];
}

async function testAllKeys() {
    if (state.busy.testingAllKeys) return;
    const keys = allEnabledKeys(readSettings());
    if (!keys.length) {
        notify('没有可测试的 Key。', 'warning');
        return;
    }
    state.busy.testingAllKeys = true;
    bump();
    refresh();
    let okCount = 0;
    for (const key of keys) {
        const result = await testSingleKey(key.id, { silent: true });
        if (result?.ok) okCount += 1;
    }
    state.busy.testingAllKeys = false;
    bump();
    refresh();
    notify(`批量验证完成：${okCount}/${keys.length} 个 Key 可用。`, okCount === keys.length ? 'success' : 'warning');
}

/**
 * 导入凭证：按前缀自动分流（AIza… → ai- 池；AQ.… → ver- 池），去重、入池并后台逐个验证。
 * 返回 { added, duplicates, rejected, ai, vertex }。
 */
function addKeys(rawText) {
    const split = splitCredentialText(rawText);
    const aiKeys = split.ai.keys;
    const vertexKeys = split.vertex.keys;
    const rejectedCount = split.rejected.length;
    if (!aiKeys.length && !vertexKeys.length) {
        notify(rejectedCount
            ? '没有识别到合法的 Key（AIza 开头的 Gemini API Key，或 AQ. 开头的 Vertex Express Key）'
            : '请先粘贴要添加的 Key。', 'warning');
        return { added: 0, duplicates: 0, rejected: rejectedCount, ai: 0, vertex: 0 };
    }
    const settings = readSettings();
    const aiResult = aiKeys.length ? addKeysToSettings(settings, aiKeys, 'manual') : { added: [], duplicates: 0 };
    const vertexResult = vertexKeys.length ? addVertexKeysToSettings(settings, vertexKeys, 'manual') : { added: [], duplicates: 0 };
    saveSettings();
    bump();
    refresh();

    const addedEntries = [
        ...aiResult.added.map((entry) => ({ entry, channel: 'ai' })),
        ...vertexResult.added.map((entry) => ({ entry, channel: 'ver' })),
    ];
    const addedCount = addedEntries.length;
    const duplicates = (aiResult.duplicates || 0) + (vertexResult.duplicates || 0);
    if (addedCount) {
        const parts = [];
        if (aiResult.added.length) parts.push(`ai- ${aiResult.added.length} 个`);
        if (vertexResult.added.length) parts.push(`ver- ${vertexResult.added.length} 个`);
        notify(`已添加 ${addedCount} 个 Key（${parts.join(' · ')}）${duplicates ? `，跳过重复 ${duplicates} 个` : ''}${rejectedCount ? `，忽略格式不对 ${rejectedCount} 行` : ''}。`, 'success');
        void (async () => {
            for (const item of addedEntries) {
                await testSingleKey(item.entry.id, { silent: true });
            }
        })();
    } else {
        notify(`没有新增 Key${duplicates ? `（${duplicates} 个已存在）` : ''}${rejectedCount ? `，${rejectedCount} 行格式不对` : ''}。`, 'info');
    }
    return {
        added: addedCount,
        duplicates,
        rejected: rejectedCount,
        ai: aiResult.added.length,
        vertex: vertexResult.added.length,
    };
}

function removeKey(id) {
    const settings = readSettings();
    const entry = findKey(settings, id);
    if (!entry) return;
    removeKeyFromSettings(settings, id);
    saveSettings();
    delete state.keyTests[id];
    bump();
    refresh();
    notify(`已删除 ${entry.label}。`, 'info');
}

function toggleKey(id, enabled) {
    const settings = readSettings();
    const entry = findKey(settings, id);
    if (!entry) return;
    entry.enabled = Boolean(enabled);
    saveSettings();
    bump();
    refresh();
    notify(`${entry.label} 已${entry.enabled ? '启用' : '停用'}。`, 'info');
}

function renameKey(id, label) {
    const settings = readSettings();
    const entry = findKey(settings, id);
    if (!entry) return;
    const next = String(label ?? '').trim().slice(0, 40);
    if (!next) return;
    entry.label = next;
    saveSettings();
    bump();
    refresh();
}

function normalizeBrowserTarget(raw) {
    try {
        const url = new URL(String(raw ?? '').trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        return url.toString();
    } catch {
        return null;
    }
}

/**
 * 用独立窗口打开官方页面（类似 App 的内置浏览器页）：
 * Google 登录 / AI Studio 禁止被 iframe 嵌入，只能用独立窗口承载；窗口尺寸按手机竖屏设置。
 */
function openBrowserPage(rawUrl) {
    const url = normalizeBrowserTarget(rawUrl);
    if (!url) {
        notify('地址不合法：仅支持 http / https 页面。', 'warning');
        return null;
    }
    try {
        const popup = typeof globalThis.open === 'function'
            ? globalThis.open(url, 'hxq-browser', popupWindowFeatures())
            : null;
        if (!popup) {
            notify(`浏览器拦截了弹窗：请允许本站弹出窗口，或手动打开 ${url}`, 'warning');
            return null;
        }
        try { popup.focus?.(); } catch { /* 忽略 */ }
        notify('已打开内置浏览器窗口：登录 Google 后复制 Key，回到「浏览器」页点「读取剪贴板并添加」。', 'info');
        return popup;
    } catch (error) {
        notify(`无法打开内置窗口：${error instanceof Error ? error.message : error}`, 'error');
        return null;
    }
}

function openKeyPage() {
    return openBrowserPage(AISTUDIO_KEY_URL);
}

/** 从剪贴板识别 AIza… Key 并直接加入 Key 池（登录后复制 Key 即可一键收取）。 */
async function captureClipboardKeys() {
    let text = '';
    try {
        if (globalThis.navigator?.clipboard?.readText) {
            text = await globalThis.navigator.clipboard.readText();
        } else {
            notify('当前环境不支持读取剪贴板，请到「密钥」页手动粘贴。', 'warning');
            return { ok: false, added: 0, duplicates: 0, found: 0, reason: 'unsupported' };
        }
    } catch {
        notify('浏览器不允许读取剪贴板：请允许剪贴板权限，或到「密钥」页手动粘贴。', 'warning');
        return { ok: false, added: 0, duplicates: 0, found: 0, reason: 'denied' };
    }
    const split = splitCredentialText(text);
    const keys = [...split.ai.keys, ...split.vertex.keys];
    if (!keys.length) {
        notify('剪贴板里没有识别到 Key：支持 AIza 开头的 Gemini API Key 与 AQ. 开头的 Vertex Express Key。请先在 AI Studio 创建 Key 并复制整段内容。', 'warning');
        return { ok: false, added: 0, duplicates: 0, found: 0, reason: 'empty' };
    }
    // addKeys 内部会按前缀分流、去重并异步逐个验证。
    const result = addKeys(keys.join('\n'));
    const added = Number(result?.added) || 0;
    const duplicates = Number(result?.duplicates) || 0;
    return { ok: added > 0, added, duplicates, found: keys.length, masked: keys.map(maskKey) };
}

async function readClipboard() {
    try {
        if (globalThis.navigator?.clipboard?.readText) {
            const text = await globalThis.navigator.clipboard.readText();
            if (text && String(text).trim()) return String(text);
            notify('剪贴板是空的。', 'info');
            return '';
        }
    } catch {
        notify('浏览器不允许读取剪贴板，请手动粘贴。', 'warning');
        return '';
    }
    notify('当前环境不支持读取剪贴板，请手动粘贴。', 'warning');
    return '';
}

function setEphemeralKey(value) {
    state.ephemeralKey = typeof value === 'string' ? value : '';
}

/* ------------------------------------------------------------------ 外部网关探测 / 测试 */

async function probeExternal() {
    if (state.busy.probe) return;
    const settings = readSettings();
    state.busy.probe = true;
    bump();
    refresh();
    const result = await probeGatewayViaSt(settings.baseUrl, state.ephemeralKey);
    state.busy.probe = false;
    state.lastProbe = result;
    if (result.ok) {
        state.externalModels = result.models;
        state.externalModelTiers = result.modelTiers || {};
        state.modelsVersion += 1;
    }
    updateSelectionFlags();
    bump();
    refresh();
    const tone = result.ok ? 'success' : result.needsKey && !state.ephemeralKey ? 'warning' : 'error';
    notify(result.message, tone);
}

function resolveExternalTestModel(settings) {
    if (settings.model) return settings.model;
    if (state.externalModels.length) return state.externalModels[0];
    const info = readConnectionInfo();
    return (info.customModel || '').trim();
}

function resolveInternalTestModel(settings) {
    const catalog = aiModelCatalog();
    const base = (parseAiModel(settings.model) || parseVertexModel(settings.model))
        ? settings.model
        : (catalog[0]?.id || '');
    return withThinkingSuffix(base, settings.thinking);
}

async function runTest() {
    if (state.busy.test) return;
    const settings = readSettings();
    const internal = settings.gatewayMode !== 'external';
    const model = internal ? resolveInternalTestModel(settings) : resolveExternalTestModel(settings);

    if (!model) {
        state.testResult = {
            ok: false,
            elapsed: 0,
            message: internal
                ? '没有可用的内置模型（ai- / ver-）。'
                : '还没有可用模型：请先在「网络」里探测外部网关，或在酒馆的模型下拉框选择模型。',
        };
        bump();
        refresh();
        return;
    }

    state.busy.test = true;
    bump();
    refresh();

    let result;
    if (internal) {
        result = await engine.testChat({ model });
    } else {
        result = await testChatViaSt({ baseUrl: settings.baseUrl, apiKey: state.ephemeralKey, model });
    }

    state.busy.test = false;
    state.testResult = result;
    bump();
    refresh();
    if (result.ok) notify(`测试成功（${formatMs(result.elapsed)}）。`, 'success');
    else notify(`测试失败：${result.message}`, 'error');
}

/* ------------------------------------------------------------------ 记录 / 悬浮窗 / 接入 */

function setRecordFilter(filter) {
    state.recordFilter = filter === 'ok' || filter === 'error' ? filter : 'all';
    bump();
    refresh();
}

function selectRecord(id) {
    state.selectedRecordId = id || null;
    bump();
    refresh();
}

function refreshRecords() {
    bump();
    refresh();
}

function clearAllRecords() {
    clearRecords();
    state.selectedRecordId = null;
    bump();
    refresh();
    notify('调用记录已清空。', 'info');
}

function setFloating(patch = {}) {
    const settings = readSettings();
    const next = { ...settings.floating };
    if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
    if (patch.collapsed !== undefined) next.collapsed = Boolean(patch.collapsed);
    if (patch.width !== undefined) {
        const width = Number(patch.width);
        if (Number.isFinite(width)) next.width = Math.round(Math.min(460, Math.max(220, width)));
    }
    if (patch.opacity !== undefined) {
        const opacity = Number(patch.opacity);
        if (Number.isFinite(opacity)) next.opacity = Math.round(Math.min(1, Math.max(0.3, opacity)) * 100) / 100;
    }
    if ('x' in patch) {
        if (patch.x === null) next.x = null;
        else if (Number.isFinite(Number(patch.x))) next.x = Math.round(Number(patch.x));
    }
    if ('y' in patch) {
        if (patch.y === null) next.y = null;
        else if (Number.isFinite(Number(patch.y))) next.y = Math.round(Number(patch.y));
    }
    settings.floating = next;
    saveSettings();
    bump();
    refresh();
}

function setEphemeralKeyPublic(value) {
    setEphemeralKey(value);
}

function openWorkbench(tab = 'overview') {
    state.workbenchOpen = true;
    try {
        workbench?.open(tab);
    } catch (error) {
        console.warn('[汇星桥] 打开工作台失败：', error);
    }
    bump();
    refresh();
}

function closeWorkbench() {
    state.workbenchOpen = false;
    try { workbench?.close(); } catch { /* 忽略 */ }
    bump();
    refresh();
}

/**
 * 接入酒馆（按当前网关模式）：
 * - 原生模式：选中「汇星桥」Provider 并把连接地址写成模式对应地址；
 * - 兼容模式：写入酒馆内置 Custom 连接。
 */
async function connectTarget() {
    if (state.busy.select) return;
    if (state.mode !== 'native' && state.mode !== 'compat') {
        notify('扩展尚未激活，无法接入。', 'error');
        return;
    }
    state.busy.select = true;
    bump();
    refresh();
    try {
        const settings = readSettings();
        const targetUrl = targetBaseUrl(settings);
        const internal = settings.gatewayMode !== 'external';
        if (state.mode === 'native') {
            await selectNativeConnection(state.registration.id);
            await sleep(220);
            fillCustomUrl(targetUrl);
            if (settings.model) applyModelToConnection(settings.model);
            await sleep(180);
        } else {
            const result = await applyCompatConnection({
                baseUrl: targetUrl,
                excludeBody: EXCLUDE_BODY_YAML,
                model: settings.model,
            });
            if (!result.ok) throw new Error(result.error || '写入失败');
        }
        updateSelectionFlags();
        notify(internal
            ? '已接入内置网关：酒馆会直接使用扩展提供的 ai- / ver- 模型目录，无需填写 API Key。'
            : '已接入外部网关：请在酒馆 API 连接页粘贴 App 概览页的本地 API Key 并点击 Connect。',
        internal ? 'success' : 'info');
    } catch (error) {
        console.error('[汇星桥] 接入失败：', error);
        notify(`接入失败：${error instanceof Error ? error.message : error}。请在酒馆 API 连接页手动选择「汇星桥」。`, 'error');
    } finally {
        state.busy.select = false;
        updateSelectionFlags();
        bump();
        refresh();
        try { ui?.renderSlot(); } catch { /* 忽略 */ }
        if (state.mode === 'native' && readSettings().gatewayMode === 'external') {
            focusCustomKey(320);
        }
    }
}

function openApiPanelAction() {
    const opened = openApiPanel();
    if (!opened) notify('没有找到 API 连接面板，请手动打开「API 连接」。', 'warning');
    else if (readSettings().gatewayMode === 'external') focusCustomKey(360);
}

/* ------------------------------------------------------------------ 诊断 */

function getDiagnosticsText() {
    const ctx = getContext();
    const settings = readSettings(ctx);
    const conn = readConnectionInfo(ctx);
    const { target } = computeConnectionTarget(ctx);
    const stats = engine ? engine.getStats() : null;
    const info = {
        extension: { name: '汇星桥', version: VERSION },
        mode: state.mode,
        gatewayMode: settings.gatewayMode,
        native: {
            available: Boolean(getNativeApi(ctx)),
            apiVersion: ctx?.customProviders?.apiVersion ?? null,
            registrationId: state.registration?.id ?? null,
            error: state.nativeError || null,
        },
        internal: {
            running: settings.internal.running !== false,
            upstreamBase: settings.internal.upstreamBase || GEMINI_API_BASE,
            keyCount: settings.internal.keys.length,
            keys: settings.internal.keys.map((key) => ({
                label: key.label,
                enabled: key.enabled !== false,
                masked: maskKey(key.key),
            })),
            vertexKeyCount: (settings.internal.vertexKeys || []).length,
            vertexKeys: (settings.internal.vertexKeys || []).map((key) => ({
                label: key.label,
                enabled: key.enabled !== false,
                masked: maskKey(key.key),
            })),
            fetchPatched: Boolean(engine?.isInstalled()),
            stats,
        },
        connection: {
            mainApi: conn.mainApi || null,
            source: conn.source || null,
            activeProviderId: conn.activeProviderId || null,
            customUrl: conn.customUrl ? displayUrl(conn.customUrl) : null,
            customModel: conn.customModel || null,
            target,
        },
        probe: state.lastProbe
            ? {
                ok: state.lastProbe.ok,
                status: state.lastProbe.status ?? null,
                elapsedMs: state.lastProbe.elapsed ?? null,
                modelCount: Array.isArray(state.lastProbe.models) ? state.lastProbe.models.length : 0,
                message: state.lastProbe.message || null,
            }
            : null,
        test: state.testResult
            ? {
                ok: state.testResult.ok,
                status: state.testResult.status ?? null,
                elapsedMs: state.testResult.elapsed ?? null,
                model: state.testResult.model || null,
                message: state.testResult.ok ? '(成功)' : state.testResult.message || null,
            }
            : null,
        storage: {
            thinking: settings.thinking || '(默认)',
            favoriteModel: settings.model || '(未选择)',
            floating: settings.floating,
            records: loadRecords().length,
        },
        page: {
            protocol: typeof location !== 'undefined' ? location.protocol : null,
            host: typeof location !== 'undefined' ? location.host : null,
            mixedContentRisk: typeof location !== 'undefined' && location.protocol === 'https:'
                && settings.gatewayMode === 'external' && /^http:\/\//i.test(settings.baseUrl),
        },
        eventsBound: state.listeners.map(([event]) => event),
    };
    return JSON.stringify(info, null, 2);
}

async function copyDiagnostics() {
    const ok = await copyToClipboard(getDiagnosticsText());
    notify(ok ? '诊断信息已复制到剪贴板。' : '复制失败，请展开诊断信息手动选择文本。', ok ? 'success' : 'warning');
}

/** 复制任意文本（工作台里的反代模板、诊断等）。 */
async function copyText(text, okMessage = '已复制到剪贴板。', failMessage = '复制失败，请手动选择文本复制。') {
    const ok = await copyToClipboard(String(text ?? ''));
    notify(ok ? okMessage : failMessage, ok ? 'success' : 'warning');
    return ok;
}

/* ------------------------------------------------------------------ 快照 */

function getSnapshot() {
    const ctx = getContext();
    const settings = readSettings(ctx);
    const conn = readConnectionInfo(ctx);
    const { target } = computeConnectionTarget(ctx);
    const activeId = conn.activeProviderId;
    const connectedNative = state.mode === 'native'
        && Boolean(state.registration)
        && activeId === state.registration.id;
    const selected = state.mode === 'native'
        ? Boolean(connectedNative)
        : (state.mode === 'compat' && conn.source === 'custom' && Boolean(target));
    const stats = engine ? engine.getStats() : {
        running: settings.internal.running !== false,
        keysTotal: settings.internal.keys.length,
        keysEnabled: settings.internal.keys.filter((key) => key.enabled !== false && key.key).length,
        keysCooling: 0,
        todayRequests: 0,
        todayErrors: 0,
        todaySuccessRate: null,
        todayTokens: 0,
        lastRequestAt: null,
        patched: false,
    };
    const keyStatuses = engine ? engine.getKeyStatuses() : [];
    return {
        version: state.version,
        state,
        mode: state.mode,
        nativeError: state.nativeError,
        settings,
        connection: conn,
        target,
        selected,
        connectedNative,
        stats,
        keyStatuses,
        records: loadRecords(),
        modelCatalog: [...aiModelCatalog(), ...vertexModelCatalog()],
        externalModels: state.externalModels,
        externalModelTiers: state.externalModelTiers,
        probe: state.lastProbe,
        testResult: state.testResult,
        keyTests: state.keyTests,
        upstreamTest: state.upstreamTest,
        recordFilter: state.recordFilter,
        selectedRecordId: state.selectedRecordId,
    };
}

/* ------------------------------------------------------------------ 酒馆事件 */

function onConnectionEvent() {
    updateSelectionFlags();
    bump();
    refresh();
    try { ui?.renderSlot(); } catch { /* 忽略 */ }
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
                try { providerId = ctx?.customProviders?.active?.() ?? null; } catch { providerId = null; }
            }
            if (providerId !== expected) return;
        } else {
            const info = readConnectionInfo(ctx);
            if (info.source !== 'custom') return;
            const { target } = computeConnectionTarget(ctx);
            if (!target) return;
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
        try { off(event, handler); } catch { /* 忽略 */ }
    }
}

/* ------------------------------------------------------------------ 魔法棒入口 */

function buildWandEntry() {
    const item = el('div', {
        id: 'hxq-wand-entry',
        class: 'list-group-item flex-container flexGap5 hxq-wand-entry',
        title: '汇星桥 · 打开内置网关工作台',
        onclick: () => controller.openWorkbench('overview'),
    },
    el('span', { class: 'extensionsMenuExtensionButton hxq-wand-icon', html: LOGO_SVG }),
    el('span', { class: 'hxq-wand-label' }, '汇星桥'),
    el('span', { class: 'hxq-dot hxq-dot-idle hxq-wand-dot', id: 'hxq-wand-dot' }));
    return item;
}

function mountWandEntry() {
    if (wandEntry && wandEntry.isConnected) return true;
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return false;
    const old = document.getElementById('hxq-wand-entry');
    if (old) old.remove();
    wandEntry = buildWandEntry();
    menu.append(wandEntry);
    updateWandDot();
    return true;
}

function updateWandDot() {
    if (!wandEntry || !wandEntry.isConnected) return;
    const dot = document.getElementById('hxq-wand-dot');
    if (!dot) return;
    const settings = readSettings();
    if (settings.gatewayMode === 'external') {
        dot.className = `${dotClassFor(state.target === 'external' ? 'ok' : 'warn')} hxq-wand-dot`;
        return;
    }
    if (!settings.internal.running) dot.className = `${dotClassFor('warn')} hxq-wand-dot`;
    else if (!settings.internal.keys.some((key) => key.enabled !== false && key.key)) dot.className = `${dotClassFor('warn')} hxq-wand-dot`;
    else dot.className = `${dotClassFor('ok')} hxq-wand-dot`;
}

function removeWandEntry() {
    try { wandEntry?.remove(); } catch { /* 忽略 */ }
    wandEntry = null;
    const old = document.getElementById('hxq-wand-entry');
    if (old) old.remove();
}

/* ------------------------------------------------------------------ 生命周期 */

function controllerApi() {
    return {
        getState: () => state,
        getSnapshot,
        getContext,
        settings: () => readSettings(),
        openWorkbench,
        closeWorkbench,
        setGatewayMode,
        toggleGateway,
        connectTarget,
        setThinking,
        setFavoriteModel,
        addKeys,
        removeKey,
        toggleKey,
        renameKey,
        testKey,
        testAllKeys,
        openKeyPage,
        openBrowserPage,
        captureClipboardKeys,
        readClipboard,
        setUpstreamBase,
        probeUpstream,
        saveExternalAddress,
        probeExternal,
        runTest,
        setEphemeralKey: setEphemeralKeyPublic,
        setRecordFilter,
        selectRecord,
        refreshRecords,
        clearRecords: clearAllRecords,
        setFloating,
        copyDiagnostics,
        copyText,
        getDiagnosticsText,
        openApiPanel: openApiPanelAction,
        openDrawer: () => ui?.openDrawer(),
    };
}

const controller = controllerApi();

function resetStateAfterDeactivate() {
    state.activated = false;
    state.mode = 'idle';
    state.nativeError = '';
    state.registration = null;
    state.lastProbe = null;
    state.testResult = null;
    state.keyTests = {};
    state.upstreamTest = null;
    state.ephemeralKey = '';
    state.externalModels = [];
    state.externalModelTiers = {};
    state.modelsVersion += 1;
    state.recordFilter = 'all';
    state.selectedRecordId = null;
    state.target = null;
    state.selected = false;
    state.connectedNative = false;
    state.workbenchOpen = false;
    state.tickCount = 0;
    state.busy = {
        probe: false,
        test: false,
        select: false,
        compat: false,
        toggling: false,
        saving: false,
        upstreamTest: false,
        testingAllKeys: false,
        keyTests: {},
    };
}

function activate() {
    if (state.activated) {
        updateSelectionFlags();
        try { ui?.renderSlot(); } catch { /* 忽略 */ }
        refresh();
        return;
    }

    const ctx = getContext();
    const settings = readSettings(ctx);

    state.nativeError = '';
    state.registration = null;
    state.listeners = [];

    // 1) 原生 Provider 或兼容模式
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

    // 2) 事件
    bindEvents(ctx);

    // 3) 内置网关引擎（拦截 fetch）
    engine = createEngine({
        getSettings: () => readSettings(),
        notify,
        onChange: () => {
            bump();
            refresh();
        },
    });
    try {
        engine.installFetch();
    } catch (error) {
        console.warn('[汇星桥] 安装内置网关拦截失败：', error);
    }

    // 4) 界面：扩展抽屉、工作台、悬浮窗、魔法棒入口
    if (!ui) ui = createUi(controller);
    const mounted = ui.mountDrawer();

    if (!workbench) workbench = createWorkbench(controller);
    workbench.mount();

    if (!floating) floating = createFloating(controller);
    floating.mount();

    mountWandEntry();

    updateSelectionFlags();
    if (state.mode === 'native') {
        try { ui.renderSlot(); } catch { /* 忽略 */ }
    }
    state.activated = true;
    bump();
    refresh();

    // 5) 页面结构出来得晚时重试挂载（抽屉 / 魔法棒菜单）
    if ((!mounted || !wandEntry?.isConnected) && !state.mountingTimer) {
        let tries = 0;
        state.mountingTimer = setInterval(() => {
            tries += 1;
            if (!state.activated || tries > 30) {
                clearInterval(state.mountingTimer);
                state.mountingTimer = null;
                return;
            }
            try { ui?.mountDrawer(); } catch { /* 忽略 */ }
            mountWandEntry();
            if (wandEntry?.isConnected && ui) {
                clearInterval(state.mountingTimer);
                state.mountingTimer = null;
            }
        }, 500);
    }

    // 6) 每秒刷新倒计时；工作台打开时每 5 秒刷新一次统计
    if (!state.tickTimer) {
        state.tickTimer = setInterval(() => {
            if (!state.activated) return;
            try { workbench?.tick(); } catch { /* 忽略 */ }
            try { floating?.tick(); } catch { /* 忽略 */ }
            state.tickCount += 1;
            if (state.workbenchOpen && state.tickCount % 5 === 0) {
                bump();
                refresh();
            }
        }, 1000);
    }
}

function deactivate() {
    if (state.mountingTimer) {
        clearInterval(state.mountingTimer);
        state.mountingTimer = null;
    }
    if (state.tickTimer) {
        clearInterval(state.tickTimer);
        state.tickTimer = null;
    }

    unbindEvents();

    try { engine?.uninstallFetch(); } catch (error) { console.warn('[汇星桥] 还原 fetch 失败：', error); }
    engine = null;

    try { state.registration?.unregister?.(); } catch (error) { console.warn('[汇星桥] 注销 Provider 失败：', error); }
    state.registration = null;

    try { floating?.destroy(); } catch (error) { console.warn('[汇星桥] 销毁悬浮窗失败：', error); }
    floating = null;

    try { workbench?.destroy(); } catch (error) { console.warn('[汇星桥] 销毁工作台失败：', error); }
    workbench = null;

    try { ui?.clearSlot(); ui?.destroy(); } catch (error) { console.warn('[汇星桥] 清理抽屉失败：', error); }
    ui = null;

    removeWandEntry();
    resetStateAfterDeactivate();
    bump();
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
    getEngine: () => engine,
    getSettings: () => readSettings(),
    defaultBaseUrl: 'http://127.0.0.1:18080/v1',
};
