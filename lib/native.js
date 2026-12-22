/**
 * 汇星桥 SillyTavern 扩展 · 原生 Custom Provider（酒馆 1.20.0+）
 *
 * 把「汇星桥」注册为 Chat Completion 源列表里的具名 Provider：
 * 端点、排除参数、模型发现、Bearer 鉴权与不支持的采样参数都预先配置好。
 * 注册调用必须是同步栈帧，酒馆会据此识别扩展身份。
 */

import {
    EXCLUDE_BODY_YAML,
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

/** 按当前设置构造 Provider 定义（每次修改地址 / 默认模型后重新提交）。 */
export function buildProviderDefinition(settings) {
    const favorite = settings?.model ? String(settings.model).trim() : '';
    return {
        label: '汇星桥',
        defaults: {
            custom_url: settings.baseUrl,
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
        auth: { mode: 'bearer', required: true },
        controls: { hide: [...UNSUPPORTED_FIELDS], show: [] },
        documentationUrl: MAIN_REPO_URL,
        note: '在汇星桥 App 概览页复制「本地 API Key」填到下方；本机填 127.0.0.1，跨设备先在 App 开启「局域网访问」并改用局域网地址。',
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
