/**
 * 汇星桥 SillyTavern 扩展 · 扩展设置区（刻意保持空白）
 *
 * v3.1 起扩展不再往「扩展设置」列表里注入任何面板：
 * - 入口只有酒馆聊天输入框左下角魔法棒菜单里的「汇星桥」；
 * - 主界面是页面内可拖动的悬浮窗，点开进入 App 风格的汇星桥页面（工作台）；
 * - 原生 Provider 插槽同样不再渲染，接入 / 思考等级 / 浏览器领 Key 都在汇星桥页面里完成。
 *
 * 保留 createUi 的导出与同名方法，避免影响旧酒馆停用 / 升级流程。
 */

export function createUi(controller) {
    function removeLegacySettingsUi() {
        for (const id of ['hxq-drawer']) {
            const old = document.getElementById?.(id);
            if (old) old.remove?.();
        }
        const slot = document.getElementById?.('custom_provider_extension_settings');
        const ours = slot?.querySelector?.('.hxq-slot');
        if (ours) ours.remove?.();
    }

    return {
        /** 不再挂载扩展设置抽屉；保留返回 true 让外层停止等待重试。 */
        mountDrawer() {
            removeLegacySettingsUi();
            return true;
        },
        destroy() {
            removeLegacySettingsUi();
        },
        /** 兼容旧入口：直接打开 App 风格主页面。 */
        openDrawer() {
            try {
                controller?.openWorkbench?.('overview');
            } catch { /* 忽略 */ }
        },
        update() {
            /* 不再有抽屉节点需要更新 */
        },
        /** 不再渲染原生 Provider 插槽。 */
        renderSlot() {
            removeLegacySettingsUi();
        },
        clearSlot() {
            removeLegacySettingsUi();
        },
    };
}
