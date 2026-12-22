/**
 * 汇星桥 SillyTavern 扩展 · 原生 Custom Provider（酒馆 1.20.0+）
 *
 * 把「汇星桥」注册为 Chat Completion 源列表里的具名 Provider：
 * - 内置网关模式：端点指向哨兵地址（由扩展页面内拦截），无需在酒馆填写 API Key；
 * - 外部网关模式：端点指向汇星桥 App 本地服务，使用 Bearer 本地密钥。
 * 注册调用必须是同步栈帧，酒馆会据此识别扩展身份。
 */

import {
    EXCLUDE_BODY_YAML,
    INTERNAL_BASE_URL,
    MAIN_REPO_URL,
    PROVIDER_ID,
    UNSUPPORTED_FIELDS,
} from './config.js';

/** 酒馆是否提供可用的 Custom Providers API v1。 */
export function getNativeApi(ctx) {
    const providers = ctx?.customProviders;
    if (providers && providers.apiVersion === 1 && typeof providers.register === 'function') {
        return providers;
    }
    return null;
}

/** 当前模式下，酒馆连接应该使用的端点地址。 */
export function targetBaseUrl(settings) {
    return settings?.gatewayMode === 'external' ? settings.baseUrl : INTERNAL_BASE_URL;
}

/** 按当前设置构造 Provider 定义（每次修改地址 / 模式 / 默认模型后重新提交）。 */
export function buildProviderDefinition(settings) {
    const internal = settings?.gatewayMode !== 'external';
    const favorite = settings?.model ? String(settings.model).trim() : '';
    return {
        label: '汇星桥',
        defaults: {
            custom_url: internal ? INTERNAL_BASE_URL : settings.baseUrl,
            custom_model: favorite,
            custom_include_headers: '',
            custom_include_body: '',
            custom_exclude_body: EXCLUDE_BODY_YAML,
            custom_prompt_post_processing: '',
        },
        models: {
            mode: 'discover',
            suggestions: favorite ? [{ id: favorite, label: `${favorite}（默认）` }] : [],
        },
        auth: internal
            ? { mode: 'none' }
            : { mode: 'bearer', required: true },
        controls: { hide: [...UNSUPPORTED_FIELDS], show: [] },
        documentationUrl: MAIN_REPO_URL,
        note: internal
            ? '内置网关模式：由本扩展在酒馆页面内直接调用 Gemini API 免费 Key 池，无需运行 App。点左下角魔法棒菜单里的「汇星桥」打开工作台，添加 Key、选择模型、查看记录与悬浮窗设置。'
            : '外部网关模式：先在汇星桥 App 启动服务，在概览页复制「本地 API Key」填到下方；本机填 127.0.0.1，跨设备先在 App 开启「局域网访问」并改用局域网地址。',
    };
}

/** 同步注册 Provider；返回酒馆的 Registration 句柄。 */
export function registerNativeProvider(ctx, settings) {
    const providers = getNativeApi(ctx);
    if (!providers) throw new Error('当前酒馆不支持 Custom Providers API v1');
    return providers.register(PROVIDER_ID, buildProviderDefinition(settings));
}

/** 更新已注册 Provider 的默认值。 */
export function updateNativeProvider(registration, settings) {
    if (!registration || typeof registration.update !== 'function') return;
    registration.update(buildProviderDefinition(settings));
}
