/**
 * 汇星桥 SillyTavern 扩展 · 酒馆界面与设置桥接
 *
 * 只通过公开上下文（SillyTavern.getContext）与页面元素与酒馆交互；
 * 所有写操作都先尝试触发官方输入事件，让酒馆自己完成状态同步与密钥校验。
 */

import {
    DEFAULT_BASE_URL,
    SETTINGS_KEY,
    THINKING_SUFFIXES,
    clampModel,
    clampUrl,
    displayUrl,
    normalizeBaseUrl,
} from './config.js';

export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** @returns {any|null} */
export function getContext() {
    try {
        return globalThis.SillyTavern?.getContext?.() ?? null;
    } catch {
        return null;
    }
}

/** 读取（必要时初始化）本扩展设置，保持对象引用稳定。 */
export function readSettings(ctx = getContext()) {
    const store = ctx?.extensionSettings;
    let saved = store && typeof store === 'object' ? store[SETTINGS_KEY] : null;
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
        saved = {};
    }
    if (typeof saved.baseUrl !== 'string' || !saved.baseUrl.trim()) saved.baseUrl = DEFAULT_BASE_URL;
    saved.baseUrl = clampUrl(saved.baseUrl);

    if (typeof saved.thinking !== 'string' || !THINKING_SUFFIXES.includes(`-${saved.thinking}`)) {
        saved.thinking = '';
    }
    saved.model = clampModel(saved.model);

    if (store && typeof store === 'object') {
        store[SETTINGS_KEY] = saved;
    }
    return saved;
}

export function saveSettings(ctx = getContext()) {
    try {
        if (typeof ctx?.saveSettingsDebounced === 'function') {
            ctx.saveSettingsDebounced();
            return;
        }
    } catch { /* 继续尝试全局函数 */ }
    try {
        if (typeof globalThis.saveSettingsDebounced === 'function') globalThis.saveSettingsDebounced();
    } catch { /* 忽略 */ }
}

/** 轻量提示：优先使用酒馆的 toastr，其次退回 console。 */
export function notify(message, type = 'info') {
    try {
        const toastr = globalThis.toastr;
        if (toastr && typeof toastr[type] === 'function') {
            toastr[type](message, '汇星桥');
            return;
        }
    } catch { /* 忽略 */ }
    const method = type === 'error' ? 'error' : type === 'warning' ? 'warn' : 'info';
    console[method](`[汇星桥] ${message}`);
}

function fireInput(element) {
    element.dispatchEvent(new Event('input', { bubbles: true }));
}

function fireChange(element) {
    element.dispatchEvent(new Event('change', { bubbles: true }));
}

function setSelectValue(id, value) {
    const element = document.getElementById(id);
    if (!element || typeof element.value !== 'string') return false;
    if (element.value === value) return true;
    element.value = value;
    fireChange(element);
    return true;
}

/** 打开酒馆的 API 连接面板（不存在或已打开时保持现状）。 */
export function openApiPanel() {
    const button = document.getElementById('API-status-top');
    if (!button) return false;
    if (!button.classList.contains('openIcon')) {
        try {
            button.click();
        } catch {
            return false;
        }
    }
    return true;
}

export function focusCustomKey(delay = 0) {
    const focus = () => {
        const input = document.getElementById('api_key_custom');
        if (!input) return;
        try {
            input.scrollIntoView({ block: 'center', behavior: 'smooth' });
            input.focus({ preventScroll: true });
        } catch { /* 忽略 */ }
    };
    if (delay > 0) setTimeout(focus, delay);
    else focus();
}

/** 当前连接摘要，用于面板状态与诊断。 */
export function readConnectionInfo(ctx = getContext()) {
    const oai = ctx?.chatCompletionSettings || {};
    let activeProviderId = null;
    try {
        activeProviderId = ctx?.customProviders?.active?.() ?? null;
    } catch { /* 忽略 */ }
    return {
        mainApi: typeof ctx?.mainApi === 'string' ? ctx.mainApi : '',
        source: typeof oai.chat_completion_source === 'string' ? oai.chat_completion_source : '',
        customUrl: typeof oai.custom_url === 'string' ? oai.custom_url : '',
        customModel: typeof oai.custom_model === 'string' ? oai.custom_model : '',
        activeProviderId,
    };
}

export function fillCustomUrl(baseUrl) {
    const input = document.getElementById('custom_api_url_text');
    if (input && typeof input.value === 'string') {
        input.value = baseUrl;
        fireInput(input);
        return true;
    }
    const oai = getContext()?.chatCompletionSettings;
    if (oai) {
        oai.custom_url = baseUrl;
        saveSettings();
        return true;
    }
    return false;
}

export function fillCustomExcludeBody(yaml) {
    const field = document.getElementById('custom_exclude_body');
    if (field && typeof field.value === 'string') {
        field.value = yaml;
        fireInput(field);
        return true;
    }
    const oai = getContext()?.chatCompletionSettings;
    if (oai) {
        oai.custom_exclude_body = yaml;
        saveSettings();
        return true;
    }
    return false;
}

/** 把模型 ID 写入当前 Custom 连接（兼容新旧两种界面）。 */
export function applyModelToConnection(model) {
    const id = clampModel(model);
    if (!id) return false;
    const ctx = getContext();
    const oai = ctx?.chatCompletionSettings;

    let applied = false;
    const input = document.getElementById('custom_model_id');
    if (input && typeof input.value === 'string') {
        input.value = id;
        fireInput(input);
        applied = true;
    }
    const select = document.getElementById('model_custom_select');
    if (select && select.options) {
        const exists = Array.from(select.options).some((option) => option.value === id);
        if (exists) {
            select.value = id;
            fireChange(select);
            applied = true;
        }
    }
    if (oai && oai.custom_model !== id) {
        oai.custom_model = id;
        saveSettings();
        applied = true;
    }
    return applied;
}

/** 把模型 ID 复制到剪贴板（带回退实现）。 */
export async function copyToClipboard(text) {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* 回退 */ }
    try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        return ok;
    } catch {
        return false;
    }
}

/**
 * 原生模式：切到 Chat Completion → Custom，并选中「汇星桥」Provider。
 * 优先直接选源下拉框里的「汇星桥」选项（酒馆会自己完成切换与 Provider 绑定），
 * 若下拉框尚未生成该选项，再退回官方 select 接口。
 * @param {string} registrationId
 */
export async function selectNativeConnection(registrationId) {
    const ctx = getContext();
    const providers = ctx?.customProviders;
    if (!providers || typeof providers.select !== 'function') {
        throw new Error('当前酒馆没有提供 Custom Provider 选择接口。');
    }

    openApiPanel();
    await sleep(160);
    setSelectValue('main_api', 'openai');
    await sleep(220);

    // 首选路径：酒馆的 Chat Completion Source 下拉框自带「Custom Providers」分组与「汇星桥」选项。
    const sourceSelect = document.getElementById('chat_completion_source');
    const optionValue = `custom:${registrationId}`;
    if (sourceSelect && sourceSelect.options) {
        const option = Array.from(sourceSelect.options).find((item) => item.value === optionValue);
        if (option) {
            sourceSelect.value = optionValue;
            fireChange(sourceSelect);
            for (let i = 0; i < 15; i += 1) {
                await sleep(120);
                try {
                    if (ctx.customProviders.active() === registrationId) break;
                } catch { /* 继续等待 */ }
            }
            try {
                if (ctx.customProviders.active() === registrationId) {
                    focusCustomKey(260);
                    return;
                }
            } catch { /* 走回退路径 */ }
        }
    }

    // 回退路径：先切源，再调用官方 select。
    if (!setSelectValue('chat_completion_source', 'custom')) {
        throw new Error('没有找到 Chat Completion Source 下拉框。');
    }
    await sleep(300);

    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            await providers.select(registrationId);
            await sleep(160);
            focusCustomKey(320);
            return;
        } catch (error) {
            lastError = error;
            await sleep(260);
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError || '选中 Provider 失败'));
}

/**
 * 兼容模式：把汇星桥写入酒馆内置的 Custom (OpenAI-compatible) 连接。
 * @param {{ baseUrl: string, excludeBody: string, model?: string }} options
 */
export async function applyCompatConnection({ baseUrl, excludeBody, model = '' }) {
    openApiPanel();
    await sleep(140);
    setSelectValue('main_api', 'openai');
    await sleep(160);
    setSelectValue('chat_completion_source', 'custom');
    await sleep(240);

    const urlApplied = fillCustomUrl(baseUrl);
    if (!urlApplied) {
        return { ok: false, error: '没有找到酒馆的自定义端点输入框（#custom_api_url_text）。' };
    }
    fillCustomExcludeBody(excludeBody);
    if (model) applyModelToConnection(model);
    saveSettings();
    await sleep(120);
    focusCustomKey(260);
    return { ok: true, url: displayUrl(baseUrl) };
}

/** 兼容模式下判断当前 Chat Completion 是否正指向本网关。 */
export function isCompatConnectionActive(baseUrl) {
    const info = readConnectionInfo();
    if (info.source !== 'custom') return false;
    const normalized = normalizeBaseUrl(info.customUrl || '');
    return normalized.ok && normalized.url === baseUrl;
}
