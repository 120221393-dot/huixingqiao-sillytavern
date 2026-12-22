/**
 * 汇星桥 SillyTavern 扩展 · 扩展设置抽屉与 Provider 插槽
 *
 * 抽屉保持精简：显示网关状态并提供「打开工作台 / 快速启停 / 接入酒馆」入口；
 * 完整功能（密钥、模型、记录、网络、设置、悬浮窗）在工作台里（魔法棒菜单 / 悬浮窗也能打开）。
 */

import {
    EXTENSION_REPO_URL,
    MAIN_REPO_URL,
    THINKING_LEVELS,
    VERSION,
} from './config.js';
import { button, dotClassFor, el, link, logo } from './dom.js';

export function createUi(controller) {
    let drawer = null;
    const nodes = {};

    function snap() {
        try {
            return controller.getSnapshot();
        } catch {
            return null;
        }
    }

    function drawerStatus(s) {
        if (!s) return { tone: 'idle', text: '未激活' };
        if (s.settings.gatewayMode === 'external') {
            return s.target === 'external'
                ? { tone: 'ok', text: '外部网关（APK）已接入' }
                : { tone: 'warn', text: '外部网关未接入' };
        }
        if (!s.settings.internal.running) return { tone: 'warn', text: '内置网关已停止' };
        if (!s.stats.keysEnabled) return { tone: 'warn', text: '内置网关运行中 · 未添加 Key' };
        return { tone: 'ok', text: `内置网关运行中 · ${s.stats.keysEnabled} 个 Key` };
    }

    function buildDrawer() {
        nodes.headerDot = el('span', { class: 'hxq-dot hxq-dot-idle' });
        nodes.headerStatus = el('span', { id: 'hxq-header-status' }, '未激活');

        const header = el('div', { class: 'inline-drawer-toggle inline-drawer-header hxq-header' },
            logo('hxq-logo-md'),
            el('div', { class: 'hxq-header-text' },
                el('b', {}, '汇星桥'),
                el('small', { class: 'hxq-header-sub' }, '内置网关 · 酒馆插件 ', nodes.headerDot, nodes.headerStatus)),
            el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }));

        nodes.modeBanner = el('div', { class: 'hxq-banner', id: 'hxq-mode-banner' });
        nodes.heroDot = el('span', { class: 'hxq-dot hxq-dot-idle' });
        nodes.heroTitle = el('b', {});
        nodes.heroDesc = el('div', { class: 'hxq-hint' });

        nodes.openBtn = button('打开工作台', {
            icon: 'fa-table-columns',
            id: 'hxq-open-workbench',
            className: 'hxq-btn-primary',
            onClick: () => controller.openWorkbench('overview'),
        });
        nodes.toggleBtn = button('停止网关', {
            icon: 'fa-pause',
            id: 'hxq-quick-toggle',
            onClick: () => controller.toggleGateway(),
        });
        nodes.connectBtn = button('一键接入酒馆', {
            icon: 'fa-plug-circle-check',
            id: 'hxq-drawer-connect',
            className: 'hxq-btn-accent',
            onClick: () => controller.connectTarget(),
        });

        nodes.content = el('div', { class: 'inline-drawer-content hxq-content' },
            el('div', { class: 'hxq-panel' },
                nodes.modeBanner,
                el('div', { class: 'hxq-card hxq-status-card' },
                    el('div', { class: 'hxq-status-hero' }, nodes.heroDot,
                        el('div', { class: 'hxq-status-hero-text' }, nodes.heroTitle, nodes.heroDesc))),
                el('div', { class: 'hxq-actions' }, nodes.openBtn, nodes.toggleBtn, nodes.connectBtn),
                el('div', { class: 'hxq-hint' },
                    '提示：酒馆聊天输入框左下角的魔法棒菜单里也有「汇星桥」入口；密钥、模型目录、调用记录、网络、悬浮窗（大小 / 透明度）都在工作台里设置。'),
                el('div', { class: 'hxq-footer' },
                    el('span', {}, `汇星桥扩展 v${VERSION}`),
                    el('span', { class: 'hxq-footer-links' },
                        link(MAIN_REPO_URL, 'App 源码'), ' · ', link(EXTENSION_REPO_URL, '扩展仓库')))));

        return el('div', { class: 'inline-drawer hxq-drawer', id: 'hxq-drawer' }, header, nodes.content);
    }

    function mountDrawer() {
        if (drawer && drawer.isConnected) return true;
        const old = document.getElementById('hxq-drawer');
        if (old) old.remove();
        const container = document.getElementById('extensions_settings')
            || document.getElementById('extensions_settings2')
            || document.getElementById('right-nav-panel')
            || document.getElementById('top-settings-holder')
            || document.body;
        if (!container) return false;
        drawer = buildDrawer();
        container.append(drawer);
        update();
        return true;
    }

    function destroy() {
        if (drawer) {
            drawer.remove();
            drawer = null;
        }
        const old = document.getElementById('hxq-drawer');
        if (old) old.remove();
        for (const key of Object.keys(nodes)) delete nodes[key];
    }

    function update() {
        const s = snap();
        if (!drawer || !s || !nodes.content) return;
        const status = drawerStatus(s);

        if (nodes.modeBanner) {
            if (s.mode === 'native') {
                nodes.modeBanner.className = 'hxq-banner hxq-banner-ok';
                nodes.modeBanner.textContent = '运行模式：原生 Provider（Custom Providers API v1 可用），酒馆的 Chat Completion Source 里可直接选择「汇星桥」。';
            } else if (s.mode === 'compat') {
                nodes.modeBanner.className = 'hxq-banner hxq-banner-warn';
                nodes.modeBanner.textContent = `当前酒馆没有可用的 Custom Providers API${s.nativeError ? `（${s.nativeError}）` : ''}，已自动改用兼容模式：写入酒馆内置 Custom 连接，功能不受影响。`;
            } else {
                nodes.modeBanner.className = 'hxq-banner';
                nodes.modeBanner.textContent = '扩展尚未激活。';
            }
        }

        nodes.headerDot.className = dotClassFor(status.tone);
        nodes.headerStatus.textContent = status.text;
        nodes.heroDot.className = dotClassFor(status.tone);
        nodes.heroTitle.textContent = status.text;
        const internal = s.settings.gatewayMode !== 'external';
        nodes.heroDesc.textContent = internal
            ? `内置网关在酒馆页面内直接运行，提供 ${s.modelCatalog?.length || 0} 个 ai- 模型、${s.stats.keysEnabled} 个可用 Key${s.stats.todayRequests ? `，今日已处理 ${s.stats.todayRequests} 次请求` : ''}。`
            : `外部网关（APK）地址：${s.settings.baseUrl}。`;

        if (nodes.toggleBtn) {
            nodes.toggleBtn.hidden = !internal;
            nodes.toggleBtn.replaceChildren(
                el('i', { class: `fa-solid ${s.settings.internal.running ? 'fa-pause' : 'fa-play'}` }),
                el('span', {}, s.settings.internal.running ? '停止网关' : '启动网关'));
        }
        if (nodes.connectBtn) {
            nodes.connectBtn.replaceChildren(
                el('i', { class: 'fa-solid fa-plug-circle-check' }),
                el('span', {}, s.target ? '重新接入酒馆' : '一键接入酒馆'));
        }
    }

    function openDrawer() {
        if (!drawer || !drawer.isConnected) mountDrawer();
        if (!drawer) return;
        const content = nodes.content;
        if (content && content.offsetParent === null) {
            const header = drawer.querySelector('.inline-drawer-toggle');
            if (header) header.click();
        }
        setTimeout(() => {
            try {
                drawer.scrollIntoView({ block: 'start', behavior: 'smooth' });
                drawer.classList.add('hxq-flash');
                setTimeout(() => drawer?.classList.remove('hxq-flash'), 900);
            } catch { /* 忽略 */ }
        }, 120);
    }

    /* ------------------------------------------------------------ Provider 插槽 */

    function renderSlot() {
        const s = snap();
        if (!s || s.mode !== 'native') return;
        const slot = document.getElementById('custom_provider_extension_settings');
        if (!slot) return;
        if (!s.connectedNative) {
            if (slot.querySelector('.hxq-slot')) slot.replaceChildren();
            return;
        }
        if (slot.querySelector('.hxq-slot')) {
            renderSlotContent(slot, s);
            return;
        }
        renderSlotContent(slot, s);
    }

    function renderSlotContent(slot, s) {
        const internal = s.settings.gatewayMode !== 'external';
        const thinkingSelect = el('select', {
            class: 'text_pole hxq-grow',
            onchange: (event) => controller.setThinking(event.target.value),
        }, THINKING_LEVELS.map((item) => el('option', { value: item.value }, item.label)));
        thinkingSelect.value = s.settings.thinking || '';

        const panel = el('div', { class: 'hxq-slot' },
            el('div', { class: 'hxq-slot-head' },
                logo('hxq-logo-sm'),
                el('b', {}, '汇星桥'),
                el('span', { class: 'hxq-tag' }, internal ? '内置网关' : '外部网关（APK）')),
            el('div', { class: 'hxq-status-line' },
                el('span', { class: dotClassFor(internal ? (s.settings.internal.running ? 'ok' : 'warn') : (s.target === 'external' ? 'ok' : 'warn')) }),
                el('span', {}, internal
                    ? (s.settings.internal.running
                        ? `运行中 · ${s.stats.keysEnabled} 个 Key · ${s.target === 'internal' ? '已接入' : '未接入'}`
                        : '内置网关已停止')
                    : (s.target === 'external' ? '外部网关已接入' : '外部网关未接入'))),
            el('div', { class: 'hxq-row' },
                button('打开工作台', {
                    icon: 'fa-table-columns',
                    className: 'hxq-btn-primary',
                    onClick: () => controller.openWorkbench('overview'),
                }),
                button('接入当前模式', {
                    icon: 'fa-wand-magic-sparkles',
                    busy: Boolean(s.state.busy.select),
                    onClick: () => controller.connectTarget(),
                })),
            el('label', { class: 'hxq-field' }, el('span', {}, '思考等级'), thinkingSelect),
            el('div', { class: 'hxq-hint' },
                internal
                    ? '内置网关模式无需 API Key：等待酒馆自动读取 ai- 模型列表（若没有出现，打开工作台点一次「测试对话」即可验证连通）。'
                    : '外部网关模式：在下方「API Key」粘贴汇星桥 App 概览页的本地 API Key 并点击 Connect。'));
        slot.replaceChildren(panel);
    }

    function clearSlot() {
        const slot = document.getElementById('custom_provider_extension_settings');
        const ours = slot?.querySelector('.hxq-slot');
        if (ours) ours.remove();
    }

    return {
        mountDrawer,
        destroy,
        openDrawer,
        update,
        renderSlot,
        clearSlot,
    };
}
