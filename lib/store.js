/**
 * 汇星桥 SillyTavern 扩展 · 设置与调用记录存储
 *
 * 设置保存在酒馆的 extensionSettings.huixingqiao（随酒馆设置落盘到本机）；
 * 调用记录保存在浏览器 localStorage（只在本机浏览器，容量小、写入频繁）。
 */

import {
    DEFAULT_BASE_URL,
    FLOATING_DEFAULTS,
    RECORDS_LIMIT,
    RECORDS_STORAGE_KEY,
    SETTINGS_KEY,
    THINKING_SUFFIXES,
    clampModel,
    clampUrl,
    cleanKey,
    nextKeyLabel,
    parseKeyLines,
    parseVertexKeyLines,
} from './config.js';
import { getContext, saveSettings as saveSettingsDebounced } from './st-bridge.js';

function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
}

function sanitizeKeyEntry(raw, index, existingLabels) {
    if (!raw || typeof raw !== 'object') return null;
    const key = cleanKey(raw.key);
    if (!key) return null;
    const label = typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim().slice(0, 40)
        : nextKeyLabel(existingLabels);
    existingLabels.push(label);
    return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `k${Date.now().toString(36)}${index}`,
        key,
        label,
        addedAt: Number.isFinite(Number(raw.addedAt)) ? Number(raw.addedAt) : Date.now(),
        enabled: raw.enabled !== false,
        source: typeof raw.source === 'string' ? raw.source.slice(0, 24) : 'manual',
    };
}

function sanitizeFloating(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const x = source.x === null || source.x === undefined ? null : clampNumber(source.x, -10000, 10000, null);
    const y = source.y === null || source.y === undefined ? null : clampNumber(source.y, -10000, 10000, null);
    return {
        enabled: source.enabled !== false,
        width: Math.round(clampNumber(source.width, 220, 460, FLOATING_DEFAULTS.width)),
        opacity: Math.round(clampNumber(source.opacity, 0.3, 1, FLOATING_DEFAULTS.opacity) * 100) / 100,
        x,
        y,
        collapsed: source.collapsed === true,
    };
}

/** 清洗某个渠道的 Key 池数组（保持对象引用稳定、id 去重、补标签）。 */
function sanitizePool(rawKeys, channel) {
    const labels = [];
    const keys = [];
    const seenIds = new Set();
    for (let i = 0; i < rawKeys.length; i += 1) {
        const entry = sanitizeKeyEntry(rawKeys[i], i, labels);
        if (!entry) continue;
        if (seenIds.has(entry.id)) entry.id = `${entry.id}-${i}`;
        seenIds.add(entry.id);
        keys.push(entry);
    }
    return keys;
}

function poolOf(settings, channel) {
    const internal = settings.internal;
    if (channel === 'ver') {
        if (!Array.isArray(internal.vertexKeys)) internal.vertexKeys = [];
        return internal.vertexKeys;
    }
    if (!Array.isArray(internal.keys)) internal.keys = [];
    return internal.keys;
}

/**
 * 读取（必要时初始化 / 迁移）本扩展设置，保持对象引用稳定。
 * v2 → v3 迁移：保留 baseUrl / thinking / model，新增内置网关与悬浮窗字段。
 */
export function readSettings(ctx = getContext()) {
    const store = ctx?.extensionSettings;
    let saved = store && typeof store === 'object' ? store[SETTINGS_KEY] : null;
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};

    if (typeof saved.baseUrl !== 'string' || !saved.baseUrl.trim()) saved.baseUrl = DEFAULT_BASE_URL;
    saved.baseUrl = clampUrl(saved.baseUrl);

    if (typeof saved.thinking !== 'string' || !THINKING_SUFFIXES.includes(`-${saved.thinking}`)) {
        saved.thinking = '';
    }
    saved.model = clampModel(saved.model);

    // 网关模式：v3 起默认使用内置网关；显式保存过 external 的保持外部网关
    saved.gatewayMode = saved.gatewayMode === 'external' ? 'external' : 'internal';

    const internal = saved.internal && typeof saved.internal === 'object' && !Array.isArray(saved.internal)
        ? saved.internal
        : {};
    internal.running = internal.running !== false;
    internal.upstreamBase = typeof internal.upstreamBase === 'string' ? clampUrl(internal.upstreamBase) : '';
    internal.keys = sanitizePool(Array.isArray(internal.keys) ? internal.keys : [], 'ai');
    internal.vertexKeys = sanitizePool(Array.isArray(internal.vertexKeys) ? internal.vertexKeys : [], 'ver');
    saved.internal = internal;

    saved.floating = sanitizeFloating(saved.floating);
    saved.version = 3;

    if (store && typeof store === 'object') {
        store[SETTINGS_KEY] = saved;
    }
    return saved;
}

export function saveSettings(ctx = getContext()) {
    saveSettingsDebounced(ctx);
}

/* ------------------------------------------------------------ Key 池操作 */

function addKeysToPool(settings, channel, parsedKeys, rejectedLength, source) {
    const pool = poolOf(settings, channel);
    const existing = new Set(pool.map((item) => item.key));
    const labels = pool.map((item) => item.label);
    const added = [];
    for (const raw of parsedKeys) {
        const key = cleanKey(raw);
        if (!key || existing.has(key)) continue;
        const label = nextKeyLabel(labels);
        labels.push(label);
        existing.add(key);
        const entry = {
            id: `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
            key,
            label,
            addedAt: Date.now(),
            enabled: true,
            source,
        };
        pool.push(entry);
        added.push(entry);
    }
    const duplicates = parsedKeys.length - added.length;
    return { added, rejected: new Array(rejectedLength).fill(''), duplicates };
}

/** 把 Gemini API 免费 Key（aiza / 普通 Key）加入 ai 池。 */
export function addKeysToSettings(settings, rawText, source = 'manual') {
    const parsed = Array.isArray(rawText)
        ? { keys: rawText.map(cleanKey).filter(Boolean), rejected: [] }
        : parseKeyLines(rawText);
    return addKeysToPool(settings, 'ai', parsed.keys, parsed.rejected.length, source);
}

/** 添加 Vertex Express Key（AQ. 开头）。 */
export function addVertexKeysToSettings(settings, rawText, source = 'manual') {
    const parsed = Array.isArray(rawText) ? rawText.map(cleanKey).filter(Boolean) : parseVertexKeyLines(rawText).keys;
    const rejected = Array.isArray(rawText) ? 0 : parseVertexKeyLines(rawText).rejected.length;
    return addKeysToPool(settings, 'ver', parsed, rejected, source);
}

export function removeKeyFromSettings(settings, id) {
    const before = settings.internal.keys.length + (settings.internal.vertexKeys?.length || 0);
    settings.internal.keys = settings.internal.keys.filter((item) => item.id !== id);
    if (Array.isArray(settings.internal.vertexKeys)) {
        settings.internal.vertexKeys = settings.internal.vertexKeys.filter((item) => item.id !== id);
    }
    return settings.internal.keys.length + (settings.internal.vertexKeys?.length || 0) !== before;
}

/** 在所有渠道池中查找 Key，返回 { entry, channel } 或 null。 */
export function findKeyEntry(settings, id) {
    const ai = (settings.internal.keys || []).find((item) => item.id === id);
    if (ai) return { entry: ai, channel: 'ai' };
    const ver = (settings.internal.vertexKeys || []).find((item) => item.id === id);
    if (ver) return { entry: ver, channel: 'ver' };
    return null;
}

export function findKey(settings, id) {
    return findKeyEntry(settings, id)?.entry || null;
}

/* ------------------------------------------------------------ 调用记录 */

const memoryRecords = [];
const listeners = new Set();

function getStorage() {
    try {
        const storage = globalThis.localStorage;
        if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
            return storage;
        }
    } catch { /* 忽略（隐私模式等） */ }
    return null;
}

export function loadRecords() {
    const storage = getStorage();
    if (!storage) return memoryRecords.slice();
    try {
        const raw = storage.getItem(RECORDS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item) => item && typeof item === 'object' && typeof item.time === 'number');
    } catch {
        return [];
    }
}

export function saveRecords(records) {
    const list = Array.isArray(records) ? records.slice(0, RECORDS_LIMIT) : [];
    const storage = getStorage();
    if (!storage) {
        memoryRecords.length = 0;
        memoryRecords.push(...list);
        return list;
    }
    try {
        storage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(list));
    } catch { /* 配额不足时忽略，保留内存 */ }
    return list;
}

export function appendRecord(record) {
    const entry = {
        id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        time: Date.now(),
        ...record,
    };
    const records = loadRecords();
    records.unshift(entry);
    if (records.length > RECORDS_LIMIT) records.length = RECORDS_LIMIT;
    saveRecords(records);
    for (const listener of listeners) {
        try { listener(entry); } catch { /* 忽略 */ }
    }
    return entry;
}

export function clearRecords() {
    saveRecords([]);
}

export function onRecordsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
}
