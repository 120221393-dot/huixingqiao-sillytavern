/**
 * 汇星桥 SillyTavern 扩展 · 页面悬浮窗
 *
 * - 可在酒馆页面内拖动、收起成悬浮球；
 * - 开关、宽度、不透明度由工作台「设置 → 悬浮窗」控制并即时生效；
 * - 展示内置网关状态、今日请求、成功率、可用 Key 与当前模型，提供快速启停与打开工作台。
 */

import { dotClassFor, el, fmtRemaining, logo } from './dom.js';

export function createFloating(controller) {
    let root = null;
    let renderedSignature = '';
    let dragCleanup = null;

    function snapshot() {
        try {
            return controller.getSnapshot();
        } catch {
            return null;
        }
    }

    function applyStyle(snap) {
        if (!root || !snap) return;
        const float = snap.settings.floating;
        root.style.display = float.enabled ? '' : 'none';
        root.style.width = float.collapsed ? '' : `${float.width}px`;
        root.style.opacity = String(float.opacity);
        if (Number.isFinite(float.x) && Number.isFinite(float.y)) {
            root.style.left = `${float.x}px`;
            root.style.top = `${float.y}px`;
            root.style.right = 'auto';
            root.style.bottom = 'auto';
        } else {
            root.style.left = '';
            root.style.top = '';
            root.style.right = '18px';
            root.style.bottom = '96px';
        }
        root.classList.toggle('hxq-float-collapsed', Boolean(float.collapsed));
    }

    function statusModel(snap) {
        if (snap.settings.gatewayMode === 'external') {
            return { tone: snap.target === 'external' ? 'ok' : 'warn', text: snap.target === 'external' ? '外部网关（APK）模式' : '外部网关未接入' };
        }
        if (!snap.settings.internal.running) return { tone: 'warn', text: '内置网关已停止' };
        if (!snap.stats.keysEnabled) return { tone: 'warn', text: '内置网关运行中 · 未添加 Key' };
        return { tone: 'ok', text: '内置网关运行中' };
    }

    function signatureOf(snap) {
        const float = snap.settings.floating;
        const st = statusModel(snap);
        return JSON.stringify({
            collapsed: float.collapsed,
            st: st.text,
            tone: st.tone,
            mode: snap.settings.gatewayMode,
            running: snap.settings.internal.running,
            requests: snap.stats.todayRequests,
            rate: snap.stats.todaySuccessRate,
            keysEnabled: snap.stats.keysEnabled,
            keysCooling: snap.stats.keysCooling,
            keysTotal: snap.stats.keysTotal,
            model: snap.settings.model || snap.connection.customModel || '',
        });
    }

    function buildCollapsed(snap) {
        const st = statusModel(snap);
        return el('div', {
            class: 'hxq-float-bubble',
            title: `汇星桥 · ${st.text}（点击展开）`,
            onclick: () => controller.setFloating({ collapsed: false }),
        },
        logo('hxq-logo-float'),
        el('span', { class: dotClassFor(st.tone), id: 'hxq-float-dot' }));
    }

    function buildExpanded(snap) {
        const st = statusModel(snap);
        const model = snap.settings.model || snap.connection.customModel || '未选择模型';
        const rate = snap.stats.todaySuccessRate === null ? '—' : `${snap.stats.todaySuccessRate}%`;
        const keysText = `${Math.max(0, snap.stats.keysEnabled - snap.stats.keysCooling)}/${snap.stats.keysEnabled}`;

        const head = el('div', { class: 'hxq-float-head', title: '按住拖动' },
            logo('hxq-logo-sm'),
            el('div', { class: 'hxq-float-title' },
                el('b', {}, '汇星桥'),
                el('small', {}, snap.settings.gatewayMode === 'external' ? '外部网关' : '内置网关')),
            el('button', {
                type: 'button',
                class: 'hxq-float-btn hxq-float-btn-collapse',
                title: '收起为悬浮球',
                'aria-label': '收起',
                onclick: (event) => {
                    event?.stopPropagation?.();
                    controller.setFloating({ collapsed: true });
                },
            }, el('i', { class: 'fa-solid fa-minus' })),
            el('button', {
                type: 'button',
                class: 'hxq-float-btn',
                title: '打开工作台',
                'aria-label': '打开工作台',
                onclick: (event) => {
                    event?.stopPropagation?.();
                    controller.openWorkbench('overview');
                },
            }, el('i', { class: 'fa-solid fa-up-right-and-down-left-from-center' })),
        );

        const body = el('div', { class: 'hxq-float-body' },
            el('div', { class: 'hxq-float-status', id: 'hxq-float-status' },
                el('span', { class: dotClassFor(st.tone) }),
                el('span', {}, st.text)),
            el('div', { class: 'hxq-float-stats' },
                el('div', { class: 'hxq-float-stat' }, el('b', {}, String(snap.stats.todayRequests)), el('small', {}, '今日请求')),
                el('div', { class: 'hxq-float-stat' }, el('b', {}, rate), el('small', {}, '成功率')),
                el('div', { class: 'hxq-float-stat' }, el('b', {}, keysText), el('small', {}, '可用 Key')),
            ),
            el('div', { class: 'hxq-float-model', title: model },
                el('i', { class: 'fa-solid fa-microchip' }),
                el('span', {}, model)),
            el('div', { class: 'hxq-float-actions' },
                el('button', {
                    type: 'button',
                    class: 'menu_button hxq-btn hxq-float-open',
                    id: 'hxq-float-open',
                    onclick: () => controller.openWorkbench('overview'),
                }, el('i', { class: 'fa-solid fa-table-columns' }), el('span', {}, '工作台')),
                snap.settings.gatewayMode === 'internal'
                    ? el('button', {
                        type: 'button',
                        class: 'menu_button hxq-btn hxq-float-toggle',
                        id: 'hxq-float-toggle',
                        title: snap.settings.internal.running ? '停止内置网关' : '启动内置网关',
                        onclick: () => controller.toggleGateway(),
                    },
                    el('i', { class: `fa-solid ${snap.settings.internal.running ? 'fa-pause' : 'fa-play'}` }),
                    el('span', {}, snap.settings.internal.running ? '停止' : '启动'))
                    : el('button', {
                        type: 'button',
                        class: 'menu_button hxq-btn hxq-float-toggle',
                        title: '打开工作台切换模式',
                        onclick: () => controller.openWorkbench('overview'),
                    }, el('i', { class: 'fa-solid fa-plug' }), el('span', {}, '外部网关')),
            ),
        );

        return [head, body];
    }

    function render(snap) {
        if (!root) return;
        const signature = signatureOf(snap);
        if (signature === renderedSignature) return;
        renderedSignature = signature;
        root.replaceChildren(...(snap.settings.floating.collapsed ? [buildCollapsed(snap)] : buildExpanded(snap)));
    }

    /* ------------------------------------------------------------ 拖动 */

    function onPointerDown(event) {
        if (!root) return;
        const target = event?.target;
        if (target && typeof target.closest === 'function' && target.closest('button')) return;
        if (event && event.button !== undefined && event.button !== 0) return;
        const snap = snapshot();
        if (!snap || !root || typeof window === 'undefined') return;
        const rect = typeof root.getBoundingClientRect === 'function'
            ? root.getBoundingClientRect()
            : { left: 0, top: 0, width: snap.settings.floating.width, height: 160 };
        const startX = Number(event?.clientX) || 0;
        const startY = Number(event?.clientY) || 0;
        const startLeft = rect.left;
        const startTop = rect.top;
        const doc = document;
        const win = typeof window !== 'undefined' ? window : {};

        const move = (ev) => {
            const dx = (Number(ev?.clientX) || 0) - startX;
            const dy = (Number(ev?.clientY) || 0) - startY;
            const width = rect.width || snap.settings.floating.width || 300;
            const maxX = Math.max(0, (win.innerWidth || 1024) - Math.min(width, win.innerWidth || 1024));
            const maxY = Math.max(0, (win.innerHeight || 768) - 48);
            const nextLeft = Math.min(maxX, Math.max(0, startLeft + dx));
            const nextTop = Math.min(maxY, Math.max(0, startTop + dy));
            root.style.left = `${nextLeft}px`;
            root.style.top = `${nextTop}px`;
            root.style.right = 'auto';
            root.style.bottom = 'auto';
            root.__hxqDrag = { x: Math.round(nextLeft), y: Math.round(nextTop) };
        };
        const up = () => {
            if (typeof doc.removeEventListener === 'function') {
                doc.removeEventListener('pointermove', move);
                doc.removeEventListener('pointerup', up);
                doc.removeEventListener('mousemove', move);
                doc.removeEventListener('mouseup', up);
            }
            const pos = root?.__hxqDrag;
            if (pos) {
                delete root.__hxqDrag;
                controller.setFloating({ x: pos.x, y: pos.y });
            }
            dragCleanup = null;
        };
        if (typeof doc.addEventListener === 'function') {
            doc.addEventListener('pointermove', move);
            doc.addEventListener('pointerup', up);
            doc.addEventListener('mousemove', move);
            doc.addEventListener('mouseup', up);
        }
        dragCleanup = up;
        event?.preventDefault?.();
    }

    /* ------------------------------------------------------------ 生命周期 */

    function mount() {
        if (root && root.isConnected) return true;
        if (!document.body) return false;
        const old = document.getElementById('hxq-float');
        if (old) old.remove();
        root = el('div', { id: 'hxq-float', class: 'hxq-float', role: 'complementary', 'aria-label': '汇星桥悬浮窗' });
        root.addEventListener('pointerdown', onPointerDown);
        document.body.append(root);
        renderedSignature = '';
        update();
        return true;
    }

    function update() {
        const snap = snapshot();
        if (!snap) return;
        if (!root || !root.isConnected) mount();
        if (!root) return;
        applyStyle(snap);
        render(snap);
    }

    function tick() {
        if (!root || !root.isConnected) return;
        const nodes = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('[data-until]') : [];
        for (const node of nodes) {
            const until = Number(node.getAttribute?.('data-until'));
            const text = fmtRemaining(until);
            if (text) node.textContent = text;
            else node.textContent = '可重试';
        }
    }

    function destroy() {
        try { dragCleanup?.(); } catch { /* 忽略 */ }
        dragCleanup = null;
        if (root) {
            root.remove();
            root = null;
        }
        const old = document.getElementById('hxq-float');
        if (old) old.remove();
        renderedSignature = '';
    }

    return { mount, destroy, update, tick };
}
