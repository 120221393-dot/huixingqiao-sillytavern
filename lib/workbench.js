/**
 * 汇星桥 SillyTavern 扩展 · 工作台（从魔法棒菜单 / 扩展抽屉 / 悬浮窗打开）
 *
 * 六个标签页，对齐 App 的主要操作：
 * - 概览：网关启停、模式切换、统计、渠道列表、最近记录
 * - 密钥：Gemini API 免费 Key 池（添加、内置浏览器领取、测试、启停、重命名、删除、额度状态）
 * - 模型：内置 ai- 模型目录（配额 / 思考等级 / 设为默认），外部网关模型
 * - 记录：调用记录列表、筛选、详情
 * - 网络：Gemini 上游中转地址、外部网关（APK）地址、浏览器能力说明
 * - 设置：接入酒馆、思考等级、悬浮窗（开关 / 大小 / 透明度 / 位置）、诊断信息
 */

import {
    AISTUDIO_KEY_URL,
    BROWSER_QUICK_LINKS,
    CHANNELS,
    EXTENSION_REPO_URL,
    GATEWAY_MODES,
    GEMINI_API_BASE,
    MAIN_REPO_URL,
    MODEL_GROUPS,
    REVERSE_PROXY_TEMPLATES,
    THINKING_LEVELS,
    VERSION,
    displayUrl,
    formatDateTime,
    formatMs,
    isFrameBlockedUrl,
    splitCredentialText,
} from './config.js';
import { button, dotClassFor, el, fmtCompactNumber, fmtRemaining, link, logo } from './dom.js';

/** 底部导航（对齐 App 的五个主标签：概览 / 密钥 / 记录 / 代理 / 设置）。 */
const TABS = [
    { id: 'overview', label: '概览', icon: 'fa-house' },
    { id: 'keys', label: '密钥', icon: 'fa-key' },
    { id: 'records', label: '记录', icon: 'fa-list' },
    { id: 'network', label: '代理', icon: 'fa-globe' },
    { id: 'settings', label: '设置', icon: 'fa-gear' },
];

/** 二级页面（对齐 App 的 push 页面：顶栏返回箭头，隐藏底部导航）。 */
const SUB_PAGES = {
    models: { label: '模型目录', subtitle: 'ai- / ver- 目录与外部网关模型' },
    browser: { label: '网页登录', subtitle: '登录与领取 Key · 凭证只存本机' },
};

const VIEWS = [...TABS, ...Object.entries(SUB_PAGES).map(([id, item]) => ({ id, ...item }))];

function badge(text, tone = 'idle') {
    return el('span', { class: `hxq-badge hxq-badge-${tone}` }, text);
}

function card(title, icon, ...children) {
    return el('div', { class: 'hxq-card' },
        title ? el('div', { class: 'hxq-card-title' }, icon ? el('i', { class: `fa-solid ${icon}` }) : null, el('span', {}, title)) : null,
        ...children.filter((child) => child !== null && child !== undefined && child !== false));
}

function kv(key, value) {
    const display = value === undefined || value === null || value === '' ? '—' : value;
    const node = el('span', { class: 'hxq-kv-v' });
    node.append(value instanceof Node ? value : document.createTextNode(String(display)));
    return el('div', { class: 'hxq-kv' }, el('span', { class: 'hxq-kv-k' }, key), node);
}

function statusInfo(snap) {
    const internal = snap.settings.gatewayMode !== 'external';
    if (!internal) {
        if (snap.target === 'external') {
            return {
                tone: 'ok',
                title: '外部网关（APK）已接入',
                desc: '酒馆连接指向汇星桥 App 的本地服务；ai- / pg- / ver- / rb- 全部渠道由 App 提供，请保持 App 的服务运行。',
            };
        }
        return {
            tone: 'warn',
            title: '外部网关模式 · 尚未接入',
            desc: '请在下方「接入酒馆」把连接切到外部网关地址，并确保汇星桥 App 已启动服务。',
        };
    }
    if (!snap.settings.internal.running) {
        return {
            tone: 'warn',
            title: '内置网关已停止',
            desc: '当前不会处理酒馆请求。点击「启动网关」后，内置网关会在酒馆页面内继续运行（无需 App，也无需后台服务）。',
        };
    }
    if (!snap.stats.keysEnabled) {
        return {
            tone: 'warn',
            title: '内置网关运行中 · 还没有可用 Key',
            desc: '到「密钥」标签页添加 Gemini API 免费 Key（AIza 开头）或 Vertex Express Key（AQ. 开头）后即可对话。',
        };
    }
    const aiCount = snap.stats.aiKeysEnabled ?? snap.stats.keysEnabled;
    const verCount = snap.stats.vertexKeysEnabled ?? 0;
    return {
        tone: 'ok',
        title: '内置网关运行中',
        desc: `已加载 ${snap.stats.keysEnabled} 个 Key（ai- ${aiCount} · ver- ${verCount}），内置网关提供 ai- / ver- 渠道；只要酒馆页面开着，网关就在运行。`,
    };
}

function renderTestResult(result) {
    if (!result) return null;
    const ok = Boolean(result.ok);
    return el('div', { class: `hxq-result ${ok ? 'hxq-result-ok' : 'hxq-result-err'}`, id: 'hxq-wb-test-result' },
        el('div', { class: 'hxq-result-head' },
            el('i', { class: `fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-exclamation'}` }),
            el('span', {}, ok ? '测试成功' : '测试失败'),
            el('span', { class: 'hxq-result-meta' },
                result.model ? `模型 ${result.model}` : '',
                result.elapsed ? ` · ${formatMs(result.elapsed)}` : '',
                result.status ? ` · HTTP ${result.status}` : '')),
        el('div', { class: 'hxq-result-body' }, ok ? (result.content || '（空响应）') : (result.message || '未知错误')),
        ok && result.usage && (result.usage.prompt_tokens || result.usage.completion_tokens)
            ? el('div', { class: 'hxq-result-usage' }, `tokens：输入 ${result.usage.prompt_tokens ?? '?'} / 输出 ${result.usage.completion_tokens ?? '?'}`)
            : null);
}

function statusBadgeForRecord(status) {
    if (status === 'ok') return badge('成功', 'ok');
    if (status === 'cancelled') return badge('已取消', 'warn');
    return badge('失败', 'err');
}

/**
 * @param {any} controller index.js 提供的控制器
 */
export function createWorkbench(controller) {
    let root = null;
    let panel = null;
    let body = null;
    let tabsBar = null;
    let headerChips = null;
    let renderedSignature = '';
    let pendingRender = false;
    let open = false;
    let tab = 'overview';
    let keyDraft = '';
    let importOpen = false;
    let importDraft = '';
    let browserUrl = AISTUDIO_KEY_URL;
    let upstreamDraft = null;
    let extUrlDraft = null;
    let extKeyDraft = '';
    let keydownHandler = null;
    let lastRootTab = 'overview';
    let backBtn = null;
    let titleText = null;
    let subtitleText = null;

    /* ------------------------------------------------------------ 构建骨架 */

    function buildTabsBar() {
        tabsBar = el('div', { class: 'hxq-wb-tabs', role: 'tablist' },
            TABS.map((item) => el('button', {
                type: 'button',
                class: 'hxq-wb-tab',
                role: 'tab',
                id: `hxq-wb-tab-${item.id}`,
                'data-tab': item.id,
                onclick: () => switchTab(item.id),
            }, el('i', { class: `fa-solid ${item.icon}` }), el('span', {}, item.label))));
        return tabsBar;
    }

    function detectTheme() {
        try {
            const body = document.body;
            if (body?.classList?.contains('dark')) return 'dark';
            const bg = typeof globalThis.getComputedStyle === 'function' && body
                ? globalThis.getComputedStyle(body).backgroundColor : '';
            const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg || '');
            if (match) {
                const [r, g, b] = match.slice(1, 4).map(Number);
                return (r * 0.299 + g * 0.587 + b * 0.114) < 128 ? 'dark' : 'light';
            }
        } catch { /* 忽略 */ }
        return 'dark';
    }

    function mount() {
        if (root && root.isConnected) return true;
        if (!document.body) return false;
        const old = document.getElementById('hxq-workbench');
        if (old) old.remove();

        headerChips = el('div', { class: 'hxq-wb-chips', id: 'hxq-wb-chips' });
        backBtn = el('button', {
            type: 'button',
            class: 'hxq-wb-back',
            id: 'hxq-wb-back',
            title: '返回',
            'aria-label': '返回',
            hidden: true,
            onclick: () => switchTab(lastRootTab),
        }, el('i', { class: 'fa-solid fa-arrow-left' }));
        const closeBtn = el('button', {
            type: 'button',
            class: 'hxq-wb-close',
            id: 'hxq-wb-close',
            title: '关闭（Esc）',
            'aria-label': '关闭',
            onclick: () => controller.closeWorkbench(),
        }, el('i', { class: 'fa-solid fa-xmark' }));
        titleText = el('b', { id: 'hxq-wb-title-text' }, '汇星桥');
        subtitleText = el('small', { id: 'hxq-wb-subtitle' }, `Gemini 渠道路由 · v${VERSION}`);

        body = el('div', { class: 'hxq-wb-body', id: 'hxq-wb-body' });

        panel = el('div', { class: 'hxq-wb', role: 'dialog', 'aria-modal': 'true', 'aria-label': '汇星桥', tabindex: '-1' },
            el('div', { class: 'hxq-wb-head' },
                backBtn,
                logo('hxq-logo-md'),
                el('div', { class: 'hxq-wb-title' }, titleText, subtitleText),
                headerChips,
                closeBtn),
            body,
            buildTabsBar());

        root = el('div', { id: 'hxq-workbench', class: 'hxq-wb-backdrop', hidden: true, 'data-hxq-theme': detectTheme() }, panel);
        root.style.display = 'none';
        root.addEventListener('click', (event) => {
            if (event && event.target === root) controller.closeWorkbench();
        });

        keydownHandler = (event) => {
            if (event?.key === 'Escape' && open) {
                try { event.stopPropagation?.(); } catch { /* 忽略 */ }
                controller.closeWorkbench();
            }
        };
        if (typeof document.addEventListener === 'function') {
            document.addEventListener('keydown', keydownHandler);
        }
        if (typeof panel.addEventListener === 'function') {
            panel.addEventListener('focusout', () => {
                setTimeout(() => {
                    if (open && pendingRender) {
                        pendingRender = false;
                        update();
                    }
                }, 0);
            });
        }
        document.body.append(root);
        renderedSignature = '';
        return true;
    }

    function updateHeader(snap) {
        if (!headerChips) return;
        const sub = SUB_PAGES[tab];
        if (backBtn) backBtn.hidden = !sub;
        if (titleText) titleText.textContent = sub ? sub.label : '汇星桥';
        if (subtitleText) subtitleText.textContent = sub ? sub.subtitle : `Gemini 渠道路由 · v${VERSION}`;
        if (tabsBar) tabsBar.hidden = Boolean(sub);
        if (root) root.setAttribute('data-hxq-theme', detectTheme());
        if (sub) {
            headerChips.replaceChildren();
            return;
        }
        const st = statusInfo(snap);
        const modeLabel = snap.settings.gatewayMode === 'external' ? '外部网关' : '内置网关';
        headerChips.replaceChildren(
            badge(modeLabel, snap.settings.gatewayMode === 'external' ? 'info' : 'brand'),
            el('span', { class: `hxq-chip-status hxq-chip-status-${st.tone}` },
                el('span', { class: dotClassFor(st.tone) }),
                el('span', {}, snap.settings.gatewayMode === 'external' ? '外部网关' : (snap.settings.internal.running ? '运行中' : '已停止'))),
        );
    }

    function switchTab(nextTab) {
        if (!VIEWS.some((item) => item.id === nextTab)) return;
        tab = nextTab;
        importOpen = false;
        if (!SUB_PAGES[tab]) lastRootTab = tab;
        pendingRender = false;
        if (open) {
            renderedSignature = '';
            update();
            if (body && typeof body.scrollTo === 'function') {
                try { body.scrollTo({ top: 0 }); } catch { /* 忽略 */ }
            }
        }
    }

    /* ------------------------------------------------------------ 概览 */

    function buildChannelCard(snap) {
        const aiCount = snap.stats.aiKeysEnabled ?? snap.stats.keysEnabled;
        const verCount = snap.stats.vertexKeysEnabled ?? 0;
        const rows = CHANNELS.map((channel) => {
            let tag;
            if (channel.internal) {
                const count = channel.id === 'ver' ? verCount : aiCount;
                tag = count
                    ? badge(`内置可用 · ${count} 个 Key`, 'ok')
                    : badge('内置可用 · 未添加 Key', 'warn');
            } else {
                tag = badge('需要外部网关（APK）', 'idle');
            }
            return el('div', { class: 'hxq-channel-row' },
                el('code', { class: 'hxq-channel-prefix' }, channel.prefix),
                el('div', { class: 'hxq-channel-main' },
                    el('b', {}, channel.title),
                    el('span', { class: 'hxq-hint' }, channel.desc)),
                tag);
        });
        return card('渠道', 'fa-diagram-project', el('div', { class: 'hxq-channel-list' }, rows));
    }

    function miniRecordRow(record) {
        return el('button', {
            type: 'button',
            class: 'hxq-record-mini',
            onclick: () => {
                controller.selectRecord(record.id);
                switchTab('records');
            },
        },
        statusBadgeForRecord(record.status),
        el('span', { class: 'hxq-record-mini-model' }, record.model || '—'),
        el('span', { class: 'hxq-record-mini-time' }, `${formatDateTime(record.time)} · ${formatMs(record.elapsedMs)}`));
    }

    function buildOverview(snap) {
        const st = statusInfo(snap);
        const internal = snap.settings.gatewayMode !== 'external';
        const modeInfo = GATEWAY_MODES.find((item) => item.value === snap.settings.gatewayMode) || GATEWAY_MODES[0];

        const statusCard = el('div', { class: 'hxq-card hxq-status-card', id: 'hxq-wb-status-card' },
            el('div', { class: 'hxq-status-hero' },
                el('span', { class: dotClassFor(st.tone) }),
                el('div', { class: 'hxq-status-hero-text' },
                    el('b', { id: 'hxq-wb-status-title' }, st.title),
                    el('div', { class: 'hxq-hint' }, st.desc))),
            el('div', { class: 'hxq-seg', role: 'group', 'aria-label': '网关模式' },
                GATEWAY_MODES.map((mode) => el('button', {
                    type: 'button',
                    class: `hxq-seg-btn${snap.settings.gatewayMode === mode.value ? ' hxq-seg-active' : ''}`,
                    'data-mode': mode.value,
                    'aria-pressed': snap.settings.gatewayMode === mode.value ? 'true' : 'false',
                    onclick: () => controller.setGatewayMode(mode.value),
                }, mode.label))),
            el('div', { class: 'hxq-hint' }, modeInfo.hint),
            el('div', { class: 'hxq-actions' },
                internal
                    ? button(snap.settings.internal.running ? '停止网关' : '启动网关', {
                        icon: snap.settings.internal.running ? 'fa-pause' : 'fa-play',
                        id: 'hxq-wb-toggle',
                        className: snap.settings.internal.running ? '' : 'hxq-btn-primary',
                        busy: Boolean(snap.state.busy.toggling),
                        onClick: () => controller.toggleGateway(),
                    })
                    : null,
                button('测试对话', {
                    icon: 'fa-bolt-lightning',
                    id: 'hxq-wb-test',
                    className: 'hxq-btn-primary',
                    busy: Boolean(snap.state.busy.test),
                    onClick: () => controller.runTest(),
                }),
                button(snap.target ? (snap.target === 'internal' ? '已接入内置网关' : '已接入外部网关') : '一键接入酒馆', {
                    icon: 'fa-plug-circle-check',
                    id: 'hxq-wb-connect',
                    className: snap.target ? '' : 'hxq-btn-accent',
                    busy: Boolean(snap.state.busy.select),
                    onClick: () => controller.connectTarget(),
                })),
            renderTestResult(snap.testResult));

        const statsCard = el('div', { class: 'hxq-stats-card' },
            el('div', { class: 'hxq-stat' }, el('b', {}, String(snap.stats.todayRequests)), el('small', {}, '今日请求')),
            el('div', { class: 'hxq-stat' }, el('b', {}, snap.stats.todaySuccessRate === null ? '—' : `${snap.stats.todaySuccessRate}%`), el('small', {}, '成功率')),
            el('div', { class: 'hxq-stat' }, el('b', {}, fmtCompactNumber(snap.stats.todayTokens)), el('small', {}, '今日 Token')),
            el('div', { class: 'hxq-stat' }, el('b', {}, `${Math.max(0, snap.stats.keysEnabled - snap.stats.keysCooling)}/${snap.stats.keysEnabled}`), el('small', {}, '可用 Key')));

        const recent = snap.records.slice(0, 5);
        const recentCard = card('最近调用', 'fa-clock-rotate-left',
            recent.length
                ? el('div', { class: 'hxq-record-mini-list' }, recent.map(miniRecordRow))
                : el('div', { class: 'hxq-empty' }, '还没有调用记录。发一条酒馆消息或点「测试对话」后，这里会出现记录。'),
            el('div', { class: 'hxq-actions' },
                button('模型目录', {
                    icon: 'fa-layer-group',
                    id: 'hxq-wb-open-models',
                    onClick: () => switchTab('models'),
                }),
                button('网页登录', {
                    icon: 'fa-arrow-right-to-bracket',
                    id: 'hxq-wb-open-browser',
                    onClick: () => {
                        browserUrl = AISTUDIO_KEY_URL;
                        switchTab('browser');
                    },
                }),
                button('查看全部记录', { icon: 'fa-list', onClick: () => switchTab('records') })));

        const modeBanner = el('div', {
            class: `hxq-banner ${snap.mode === 'native' ? 'hxq-banner-ok' : 'hxq-banner-warn'}`,
            id: 'hxq-mode-banner',
        }, snap.mode === 'native'
            ? '运行模式：原生 Provider（酒馆的 Chat Completion Source 里可直接选择「汇星桥」）。'
            : snap.mode === 'compat'
                ? `当前酒馆没有可用的 Custom Providers API${snap.nativeError ? `（${snap.nativeError}）` : ''}，已自动改用兼容模式：写入酒馆内置 Custom 连接，功能不受影响。`
                : '扩展尚未激活。');

        return [
            statusCard,
            statsCard,
            modeBanner,
            buildChannelCard(snap),
            recentCard,
        ];
    }

    /* ------------------------------------------------------------ 浏览器 */

    function normalizeBrowserInput(raw) {
        let value = String(raw ?? '').trim();
        if (!value) return null;
        if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
        try {
            const url = new URL(value);
            if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
            return url.toString();
        } catch {
            return null;
        }
    }

    function buildBrowser(snap) {
        const addressInput = el('input', {
            type: 'text',
            class: 'text_pole hxq-browser-address',
            id: 'hxq-browser-address',
            value: browserUrl,
            placeholder: '输入网址，例如 https://aistudio.google.com/app/apikey',
            spellcheck: 'false',
            autocomplete: 'off',
            onkeydown: (event) => {
                if (event?.key === 'Enter') {
                    event.preventDefault?.();
                    load(addressInput.value);
                }
            },
        });

        const frame = el('iframe', {
            class: 'hxq-browser-frame',
            id: 'hxq-browser-frame',
            title: '汇星桥内置浏览器',
            referrerpolicy: 'no-referrer',
        });

        const fallback = el('div', { class: 'hxq-browser-fallback', id: 'hxq-browser-fallback' });
        const status = el('div', { class: 'hxq-browser-status', id: 'hxq-browser-status' });
        const loginPillText = el('span', {}, '请完成 Google 登录');
        const loginPill = el('div', { class: 'hxq-login-pill', id: 'hxq-browser-pill' },
            el('span', { class: 'hxq-dot hxq-dot-warn' }), loginPillText);
        const captureResult = el('div', { class: 'hxq-browser-capture-result', id: 'hxq-browser-capture-result' },
            snap.stats.keysEnabled
                ? `当前 Key 池：${snap.stats.keysEnabled} 个可用 Key`
                : '当前 Key 池为空：登录 AI Studio 创建 Key 并复制后，点下面的按钮即可添加。');

        function buildBlockedFallback(url) {
            return [
                el('div', { class: 'hxq-browser-fallback-icon' }, el('i', { class: 'fa-solid fa-shield-halved' })),
                el('b', {}, 'Google 页面不允许被嵌入 iframe'),
                el('div', { class: 'hxq-hint' },
                    'AI Studio、Google 账号登录和 Cloud 控制台都会通过 X-Frame-Options / frame-ancestors 禁止被扩展页面嵌入，这是浏览器的安全策略，扩展无法绕过。点「在独立窗口打开」会弹出一个接近手机尺寸的独立窗口加载官方页面；登录并复制 Key 后，回到这里点「读取剪贴板并添加 Key」。'),
                el('div', { class: 'hxq-browser-fallback-url' }, url),
                el('div', { class: 'hxq-actions' },
                    button('在独立窗口打开', {
                        icon: 'fa-arrow-up-right-from-square',
                        id: 'hxq-browser-fallback-open',
                        className: 'hxq-btn-primary',
                        onClick: () => controller.openBrowserPage(browserUrl),
                    }),
                    button('复制地址', {
                        icon: 'fa-copy',
                        onClick: () => controller.copyText(browserUrl, '已复制地址'),
                    })),
            ];
        }

        function load(raw) {
            const next = normalizeBrowserInput(raw);
            if (!next) {
                status.textContent = '地址不合法：仅支持 http / https 页面。';
                return;
            }
            browserUrl = next;
            addressInput.value = next;
            if (isFrameBlockedUrl(next)) {
                frame.hidden = true;
                try {
                    if (typeof frame.removeAttribute === 'function') frame.removeAttribute('src');
                    else frame.setAttribute?.('src', 'about:blank');
                } catch { /* 忽略 */ }
                fallback.hidden = false;
                fallback.replaceChildren(...buildBlockedFallback(next));
                status.textContent = '该站点禁止 iframe 内嵌 · 请使用「独立窗口打开」';
                loginPillText.textContent = 'Google 页面禁止嵌入，需在新窗口完成登录';
            } else {
                fallback.hidden = true;
                fallback.replaceChildren();
                frame.hidden = false;
                try { frame.src = next; } catch { /* 忽略 */ }
                status.textContent = `正在加载：${next}`;
                loginPillText.textContent = '页面内浏览';
            }
        }

        const toolbar = el('div', { class: 'hxq-browser-bar' },
            el('span', { class: 'hxq-browser-secure', title: '内置浏览器' }, el('i', { class: 'fa-solid fa-lock' })),
            addressInput,
            button('前往', { id: 'hxq-browser-go', onClick: () => load(addressInput.value) }),
            button('刷新', {
                id: 'hxq-browser-reload',
                onClick: () => {
                    if (isFrameBlockedUrl(browserUrl)) controller.openBrowserPage(browserUrl);
                    else load(browserUrl);
                },
            }),
            button('独立窗口', {
                id: 'hxq-browser-open',
                icon: 'fa-arrow-up-right-from-square',
                onClick: () => controller.openBrowserPage(browserUrl),
            }));

        const quick = el('div', { class: 'hxq-browser-quick' },
            BROWSER_QUICK_LINKS.map((item) => el('button', {
                type: 'button',
                class: 'hxq-browser-quick-btn',
                id: `hxq-browser-quick-${item.id}`,
                onclick: () => {
                    load(item.url);
                    if (isFrameBlockedUrl(item.url)) controller.openBrowserPage(item.url);
                },
            }, el('i', { class: 'fa-solid fa-circle-chevron-right' }), el('span', {}, item.label))));

        const stage = el('div', { class: 'hxq-browser-stage' }, frame, fallback);
        const shell = el('div', { class: 'hxq-browser-shell', id: 'hxq-browser-shell' }, loginPill, toolbar, quick, status, stage);

        const captureCard = card('从剪贴板收取 Key', 'fa-clipboard',
            el('div', { class: 'hxq-hint' },
                '在独立窗口里登录 Google 并到 AI Studio 点 Create API key，复制整段 Key（通常以 AIza 开头）；回到本页点下面的按钮，扩展会自动识别剪贴板里的 Key 并加入 Key 池。剪贴板里若是 AQ. 开头的 Vertex Express Key 也会自动收进 ver- 池。剪贴板读取由浏览器在点击时授权，Key 只保存在本机酒馆设置里。'),
            el('div', { class: 'hxq-actions' },
                button('读取剪贴板并添加 Key', {
                    icon: 'fa-clipboard-check',
                    id: 'hxq-browser-capture',
                    className: 'hxq-btn-primary',
                    onClick: async () => {
                        captureResult.textContent = '正在读取剪贴板…';
                        try {
                            const result = await controller.captureClipboardKeys();
                            if (!result || !result.found) {
                                captureResult.textContent = result?.reason === 'denied'
                                    ? '浏览器拒绝读取剪贴板：请到「密钥」页手动粘贴。'
                                    : result?.reason === 'unsupported'
                                        ? '当前环境不支持读取剪贴板：请到「密钥」页手动粘贴。'
                                        : '剪贴板里没有识别到 Key（AIza… 或 AQ.…）：请先在 AI Studio 点 Create API key 并复制。';
                                return;
                            }
                            captureResult.textContent = `识别到 ${result.found} 个 Key：新增 ${result.added} 个${result.duplicates ? `，重复 ${result.duplicates} 个` : ''}。`;
                        } catch (error) {
                            captureResult.textContent = `读取失败：${error instanceof Error ? error.message : error}`;
                        }
                    },
                }),
                button('打开密钥管理', {
                    icon: 'fa-key',
                    id: 'hxq-browser-to-keys',
                    onClick: () => switchTab('keys'),
                })),
            captureResult,
            el('div', { class: 'hxq-browser-steps' },
                el('span', {}, el('b', {}, '1'), ' 点上方「AI Studio 领 Key」打开独立窗口'),
                el('span', {}, el('b', {}, '2'), ' 登录 Google，点 Create API key 并复制'),
                el('span', {}, el('b', {}, '3'), ' 回到这里点「读取剪贴板并添加 Key」'),
                el('span', {}, el('b', {}, '4'), ' 到「概览」点「一键接入酒馆」并开聊')));

        const explainCard = card('内置浏览器说明', 'fa-circle-info',
            el('div', { class: 'hxq-hint' },
                '浏览器里的扩展无法像 APK 那样创建真正的内嵌 WebView：Google 登录页禁止 iframe 嵌入、扩展也读不到其他站点的 Cookie。因此：'),
            el('ul', { class: 'hxq-browser-notes' },
                el('li', {}, 'Google / AI Studio 页面用「独立窗口」打开，独立窗口就是官方页面，登录与创建 Key 与普通浏览器一致；'),
                el('li', {}, '其他允许内嵌的网址会直接显示在下方浏览器框里；'),
                el('li', {}, 'Playground 账号池、Vertex Express 自动出 Key（Google 授权）与 Robin OAuth 需要 App 的 WebView 签名与回环授权，浏览器做不到；手动复制的 AQ. Key 可以用「密钥 → 导入凭证」直接导入。')));

        load(browserUrl);

        return [shell, captureCard, explainCard];
    }

    /* ------------------------------------------------------------ 密钥 */

    function buildKeyCard(keyStatus, snap) {
        const keyTest = snap.keyTests?.[keyStatus.id] || null;
        const remaining = keyStatus.cooling ? fmtRemaining(keyStatus.cooldownUntil) : '';

        const header = el('div', { class: 'hxq-key-head' },
            el('div', { class: 'hxq-key-title' },
                el('b', {}, keyStatus.label),
                el('code', { class: 'hxq-key-mask' }, keyStatus.masked)),
            el('div', { class: 'hxq-key-tools' },
                el('label', { class: 'checkbox_label hxq-key-enable', title: '启用 / 停用这个 Key' },
                    el('input', {
                        type: 'checkbox',
                        checked: keyStatus.enabled ? true : undefined,
                        onchange: (event) => controller.toggleKey(keyStatus.id, Boolean(event.target.checked)),
                    }),
                    el('span', {}, keyStatus.enabled ? '启用' : '停用')),
                button('测试', {
                    icon: 'fa-vial',
                    busy: Boolean(snap.state.busy.keyTests?.[keyStatus.id]),
                    onClick: () => controller.testKey(keyStatus.id),
                }),
                button('重命名', {
                    icon: 'fa-pen',
                    onClick: () => {
                        const next = typeof globalThis.prompt === 'function'
                            ? globalThis.prompt('重命名 Key', keyStatus.label)
                            : null;
                        if (next && next.trim()) controller.renameKey(keyStatus.id, next.trim());
                    },
                }),
                button('删除', {
                    icon: 'fa-trash-can',
                    className: 'hxq-btn-danger',
                    onClick: () => controller.removeKey(keyStatus.id),
                })));

        const isVertex = keyStatus.channel === 'ver';
        const badges = el('div', { class: 'hxq-key-badges' },
            badge(isVertex ? 'ver- · Vertex Express' : 'ai- · Gemini API', isVertex ? 'info' : 'brand'),
            badge(keyStatus.enabled ? '已启用' : '已停用', keyStatus.enabled ? 'ok' : 'idle'),
            keyStatus.cooling
                ? el('span', { class: 'hxq-badge hxq-badge-warn hxq-countdown', 'data-until': String(keyStatus.cooldownUntil) }, `冷却中 ${remaining}`)
                : null,
            el('span', { class: 'hxq-hint' }, `使用 ${keyStatus.uses} 次 · 失败 ${keyStatus.errors} 次`));

        const routes = Array.isArray(keyStatus.routes) ? keyStatus.routes : [];
        const routesNode = routes.length
            ? el('details', { class: 'hxq-routes' },
                el('summary', {}, isVertex
                    ? `各模型每分钟额度与冷却（${routes.length} 条路由）`
                    : `各模型额度与冷却（${routes.length} 个模型已有调用）`),
                el('div', { class: 'hxq-route-list' },
                    routes.map((route) => el('div', { class: 'hxq-route-row' },
                        el('code', { class: 'hxq-route-model' }, route.model),
                        el('span', {}, `RPM ${route.usedInWindow}/${route.limit}`),
                        isVertex ? null : el('span', {}, `TPM ${fmtCompactNumber(route.tokensInWindow)}/${fmtCompactNumber(route.tpm)}`),
                        isVertex ? null : el('span', {}, `今日剩余 ${route.dayRemaining}/${route.totalDay}`),
                        route.cooling
                            ? el('span', { class: 'hxq-warn-text hxq-countdown', 'data-until': String(route.cooldownUntil) }, `冷却中 ${fmtRemaining(route.cooldownUntil)}`)
                            : null,
                        route.lastError ? el('span', { class: 'hxq-err-text', title: route.lastError }, route.lastError) : null))))
            : null;

        const errorNode = keyStatus.lastError
            ? el('div', { class: 'hxq-key-error' }, el('i', { class: 'fa-solid fa-triangle-exclamation' }), el('span', {}, keyStatus.lastError))
            : null;

        const testNode = keyTest
            ? el('div', { class: `hxq-key-test ${keyTest.ok ? 'hxq-key-test-ok' : 'hxq-key-test-err'}` },
                el('i', { class: `fa-solid ${keyTest.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}` }),
                el('span', {}, `${keyTest.ok ? '可用' : '不可用'}${keyTest.status ? ` · HTTP ${keyTest.status}` : ''}${keyTest.elapsed ? ` · ${formatMs(keyTest.elapsed)}` : ''} · ${keyTest.message || ''}`))
            : null;

        return el('div', { class: 'hxq-key-card', 'data-key-id': keyStatus.id }, header, badges, errorNode, testNode, routesNode);
    }

    function buildImportModal() {
        const preview = el('div', { class: 'hxq-import-preview', id: 'hxq-import-preview' });
        const refreshPreview = () => {
            const split = splitCredentialText(importDraft);
            preview.replaceChildren(
                el('span', { class: 'hxq-import-chip hxq-import-chip-ai' }, `ai- ${split.ai.keys.length} 个`),
                el('span', { class: 'hxq-import-chip hxq-import-chip-ver' }, `ver- ${split.vertex.keys.length} 个`),
                split.rejected.length
                    ? el('span', { class: 'hxq-import-chip hxq-import-chip-bad' }, `忽略 ${split.rejected.length} 行`)
                    : null,
            );
        };
        const close = () => {
            importOpen = false;
            if (open) {
                renderedSignature = '';
                update();
            }
        };
        const textarea = el('textarea', {
            id: 'hxq-import-text',
            class: 'text_pole hxq-textarea hxq-import-text',
            rows: '7',
            placeholder: '粘贴 Key（可多行）：\nAIza… → Gemini API 免费 Key（进入 ai- 池）\nAQ.… → Vertex Express Key（进入 ver- 池）',
            spellcheck: 'false',
            autocomplete: 'off',
            oninput: (event) => {
                importDraft = String(event.target.value || '');
                refreshPreview();
            },
        });
        textarea.value = importDraft;
        refreshPreview();
        const modal = el('div', {
            class: 'hxq-import-overlay',
            id: 'hxq-import-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': '导入凭证',
        }, el('div', { class: 'hxq-import-dialog' },
            el('div', { class: 'hxq-import-head' },
                el('b', {}, '导入凭证'),
                el('button', {
                    type: 'button',
                    class: 'hxq-import-close',
                    id: 'hxq-import-close',
                    title: '关闭',
                    onclick: close,
                }, el('i', { class: 'fa-solid fa-xmark' }))),
            el('div', { class: 'hxq-hint' },
                '自动按前缀分流：AIza 开头进入 Gemini API 免费 Key（ai-）；AQ. 开头进入 Vertex Express（ver-）。去重后入池并自动逐个验证，凭证只保存在本机酒馆设置里。'),
            textarea,
            preview,
            el('div', { class: 'hxq-actions hxq-import-actions' },
                button('从剪贴板读取', {
                    icon: 'fa-clipboard',
                    id: 'hxq-import-clipboard',
                    onClick: async () => {
                        const clip = await controller.readClipboard();
                        if (clip) {
                            importDraft = clip;
                            textarea.value = clip;
                            refreshPreview();
                        }
                    },
                }),
                button('取消', { id: 'hxq-import-cancel', onClick: close }),
                button('导入并验证', {
                    icon: 'fa-file-import',
                    id: 'hxq-import-submit',
                    className: 'hxq-btn-primary',
                    onClick: () => {
                        const value = textarea.value || importDraft || '';
                        if (!value.trim()) return;
                        controller.addKeys(value);
                        importDraft = '';
                        importOpen = false;
                        if (open) {
                            renderedSignature = '';
                            update();
                        }
                    },
                }))));
        modal.addEventListener?.('click', (event) => {
            if (event && event.target === modal) close();
        });
        return modal;
    }

    function buildKeys(snap) {
        const keyStatuses = snap.keyStatuses || [];
        const aiKeys = keyStatuses.filter((item) => item.channel !== 'ver');
        const verKeys = keyStatuses.filter((item) => item.channel === 'ver');
        const busyAdd = Boolean(snap.state.busy.addingKeys);
        const busyAll = Boolean(snap.state.busy.testingAllKeys);

        const textarea = el('textarea', {
            id: 'hxq-key-textarea',
            class: 'text_pole hxq-textarea',
            rows: '3',
            placeholder: '粘贴 Key，每行一个：AIza… 为 Gemini API 免费 Key；AQ.… 为 Vertex Express Key',
            spellcheck: 'false',
            autocomplete: 'off',
            oninput: (event) => { keyDraft = String(event.target.value || ''); },
        });
        textarea.value = keyDraft;

        const addCard = card('添加 / 导入凭证', 'fa-key',
            el('div', { class: 'hxq-hint' },
                '支持两种 Key，按前缀自动分流：AIza 开头 → Gemini API 免费 Key（ai- 渠道，Flash 系列 5 次/分 · 20 次/天，Flash-Lite 15 次/分 · 500 次/天）；AQ. 开头 → Vertex Express（ver- 渠道，4.x 模型自动在 eu.rep / us.rep 间切换，按模型每分钟限速）。凭证只保存在本机酒馆设置里，不会上传。'),
            textarea,
            el('div', { class: 'hxq-actions' },
                button('导入凭证', {
                    icon: 'fa-file-import',
                    id: 'hxq-wb-open-import',
                    className: 'hxq-btn-accent',
                    onClick: () => {
                        importOpen = true;
                        importDraft = keyDraft || '';
                        if (open) {
                            renderedSignature = '';
                            update();
                        }
                    },
                }),
                button('添加 Key', {
                    icon: 'fa-plus',
                    id: 'hxq-wb-add-keys',
                    className: 'hxq-btn-primary',
                    busy: busyAdd,
                    onClick: () => {
                        const text = textarea.value || keyDraft;
                        keyDraft = '';
                        const result = controller.addKeys(text) || {};
                        if (!result.added && !result.duplicates) keyDraft = text;
                        if (open) {
                            renderedSignature = '';
                            update();
                        }
                    },
                }),
                button('内置浏览器领取 Key', {
                    icon: 'fa-globe',
                    id: 'hxq-wb-open-key-page',
                    onClick: () => {
                        browserUrl = AISTUDIO_KEY_URL;
                        switchTab('browser');
                    },
                }),
                button('从剪贴板读取', {
                    icon: 'fa-clipboard',
                    id: 'hxq-wb-read-clipboard',
                    onClick: async () => {
                        const text = await controller.readClipboard();
                        if (text) {
                            keyDraft = keyDraft ? `${keyDraft}\n${text}` : text;
                            if (open) {
                                renderedSignature = '';
                                update();
                            }
                        }
                    },
                }),
                button('批量验证', {
                    icon: 'fa-shield-halved',
                    id: 'hxq-wb-test-all-keys',
                    busy: busyAll,
                    disabled: !keyStatuses.length,
                    onClick: () => controller.testAllKeys(),
                })),
            el('div', { class: 'hxq-hint' },
                '「内置浏览器领取 Key」会切到网页登录页，用独立窗口打开 Google AI Studio 的 API Key 页面：登录 Google 账号后创建 / 复制 Key，回到网页登录页点「读取剪贴板并添加 Key」即可自动收取。Vertex Express 的 AQ. Key 可从 App 或 Google Cloud 控制台复制后，用「导入凭证」粘贴。浏览器安全策略禁止扩展读取 Google 页面内容与 Cookie，所以无法像 APK 的内置 WebView 那样自动提取。'));

        const aiList = aiKeys.length
            ? el('div', { class: 'hxq-key-list', id: 'hxq-key-list-ai' }, aiKeys.map((item) => buildKeyCard(item, snap)))
            : el('div', { class: 'hxq-empty' }, '还没有 Gemini API 免费 Key。点上方「内置浏览器领取 Key」到 AI Studio 创建，或直接粘贴 AIza… 并点「添加 Key」。');
        const verList = verKeys.length
            ? el('div', { class: 'hxq-key-list', id: 'hxq-key-list-ver' }, verKeys.map((item) => buildKeyCard(item, snap)))
            : el('div', { class: 'hxq-empty' }, '还没有 Vertex Express Key。点上方「导入凭证」粘贴 AQ.… 开头的 Key，或在 App 的「Vertex Express 渠道」复制 Key 后导入。');

        const aiCard = card(`Gemini API 免费 Key（ai-）· ${aiKeys.length}`, 'fa-key', aiList);
        const verCard = card(`Vertex Express Key（ver-）· ${verKeys.length}`, 'fa-cloud', verList);

        return [importOpen ? buildImportModal() : null, addCard, aiCard, verCard];
    }

    /* ------------------------------------------------------------ 模型 */

    function buildModels(snap) {
        const activeModel = snap.settings.model || '';
        const catalog = snap.modelCatalog || [];
        const rows = catalog.map((model) => el('div', { class: 'hxq-model-row' },
            el('div', { class: 'hxq-model-main' },
                el('div', { class: 'hxq-model-head' },
                    badge(model.channel === 'ver' ? 'ver-' : 'ai-', model.channel === 'ver' ? 'info' : 'brand'),
                    el('code', { class: 'hxq-model-id' }, model.id),
                    activeModel === model.id ? badge('当前默认', 'brand') : null,
                    model.channel === 'ver' && !snap.stats.vertexKeysEnabled ? badge('需 Vertex Key', 'idle') : null),
                el('div', { class: 'hxq-model-meta' },
                    el('span', {}, model.quota.source),
                    el('span', {}, `上下文 ${fmtCompactNumber(model.inputLimit)} · 输出 ${fmtCompactNumber(model.outputLimit)}`),
                    model.thinkingLevels.length
                        ? el('span', {}, `思考等级：${model.thinkingLevels.map((item) => item.toLowerCase()).join(' / ')}`)
                        : null)),
            button(activeModel === model.id ? '当前默认' : '设为默认', {
                icon: 'fa-star',
                className: activeModel === model.id ? 'hxq-btn-ghost' : '',
                onClick: () => controller.setFavoriteModel(model.id),
            })));

        const internalCard = card('内置网关模型目录（ai- / ver- 渠道）', 'fa-layer-group',
            el('div', { class: 'hxq-hint' },
                '这些模型由扩展的内置网关直接调用上游提供：ai- 走 Gemini API 免费 Key；ver- 走 Vertex Express（需在「密钥」页添加 AQ. 开头的 Key；配置后模型目录与酒馆模型下拉框会自动出现 ver- 模型）。思考等级可在「设置」统一选择，或直接使用带后缀的模型 ID（如 ai-gemini-3.8-flash-high、ver-gemini-3.8-flash-low）。'),
            el('div', { class: 'hxq-model-list' }, rows));

        const external = Array.isArray(snap.externalModels) ? snap.externalModels : [];
        const externalNodes = [];
        if (external.length) {
            for (const group of MODEL_GROUPS) {
                const ids = external.filter((id) => (group.prefix ? id.startsWith(group.prefix) : !MODEL_GROUPS.slice(0, -1).some((item) => id.startsWith(item.prefix))));
                if (!ids.length) continue;
                externalNodes.push(el('div', { class: 'hxq-group' },
                    el('div', { class: 'hxq-group-head' },
                        el('span', { class: 'hxq-group-title' }, group.title),
                        el('span', { class: 'hxq-group-hint' }, group.hint),
                        el('span', { class: 'hxq-group-count' }, String(ids.length))),
                    el('div', { class: 'hxq-chips' },
                        ids.map((id) => el('button', {
                            type: 'button',
                            class: `hxq-chip${id === activeModel ? ' hxq-chip-selected' : ''}`,
                            title: id === activeModel ? '当前默认模型' : '点击设为默认模型',
                            onclick: () => controller.setFavoriteModel(id),
                        }, el('span', { class: 'hxq-chip-id' }, id), id === activeModel ? el('i', { class: 'fa-solid fa-star' }) : null)))));
            }
        }
        const externalCard = card('外部网关模型（APK）', 'fa-plug',
            external.length
                ? [el('div', { class: 'hxq-hint' }, '来自外部网关的模型目录，点击可设为默认模型；pg- / ver- / rb- 渠道需要 App 运行。'), ...externalNodes]
                : el('div', { class: 'hxq-hint' }, '切换到「外部网关（APK）」模式并在「网络」里探测后，这里会列出 App 提供的全部渠道模型（ai- / pg- / ver- / rb-）。'));

        return [internalCard, externalCard];
    }

    /* ------------------------------------------------------------ 记录 */

    function renderRecordDetail(record) {
        if (!record) {
            return el('div', { class: 'hxq-record-detail hxq-empty' }, '点击左侧任意一条记录查看详情。');
        }
        const attempts = Array.isArray(record.attempts) && record.attempts.length
            ? el('div', { class: 'hxq-kv' },
                el('span', { class: 'hxq-kv-k' }, '尝试过的 Key'),
                el('div', { class: 'hxq-kv-v hxq-attempts' },
                    record.attempts.map((item) => el('div', { class: 'hxq-attempt' },
                        el('span', {}, `${item.key || '—'} · ${item.status ? `HTTP ${item.status}` : '跳过'}`),
                        el('span', { class: 'hxq-attempt-msg' }, item.message || '')))))
            : null;
        return el('div', { class: 'hxq-record-detail', id: 'hxq-wb-record-detail' },
            el('div', { class: 'hxq-record-detail-head' },
                statusBadgeForRecord(record.status),
                el('b', {}, record.model || '—'),
                record.source === 'test' ? badge('测试对话', 'info') : null),
            kv('时间', formatDateTime(record.time)),
            kv('模型', record.model),
            kv('基础模型', record.baseModel),
            kv('思考等级', record.thinking || '默认'),
            kv('渠道', record.channel || 'ai'),
            kv('Key', record.keyLabel ? `${record.keyLabel}${record.keyIndex ? `（#${record.keyIndex}）` : ''}` : '—'),
            kv('HTTP 状态', record.httpStatus || '—'),
            kv('耗时', formatMs(record.elapsedMs) || '—'),
            kv('输入 tokens', record.promptTokens ?? '—'),
            kv('输出 tokens', record.completionTokens ?? '—'),
            kv('合计 tokens', record.totalTokens ?? '—'),
            kv('finish_reason', record.finishReason || '—'),
            kv('流式', record.stream ? '是' : '否'),
            record.error ? kv('错误', el('span', { class: 'hxq-err-text' }, record.error)) : null,
            attempts,
            record.requestPreview ? kv('请求预览', el('span', { class: 'hxq-preview' }, record.requestPreview)) : null,
            record.responsePreview ? kv('响应预览', el('span', { class: 'hxq-preview' }, record.responsePreview)) : null);
    }

    function buildRecords(snap) {
        const filter = snap.recordFilter || 'all';
        const all = snap.records || [];
        const filtered = all.filter((record) => {
            if (filter === 'ok') return record.status === 'ok';
            if (filter === 'error') return record.status !== 'ok';
            return true;
        });
        const selected = filtered.find((record) => record.id === snap.selectedRecordId)
            || all.find((record) => record.id === snap.selectedRecordId)
            || null;

        const toolbar = el('div', { class: 'hxq-records-toolbar' },
            el('div', { class: 'hxq-filter-group' },
                [['all', '全部'], ['ok', '成功'], ['error', '失败']].map(([value, label]) => el('button', {
                    type: 'button',
                    class: `hxq-filter-btn${filter === value ? ' hxq-filter-active' : ''}`,
                    onclick: () => controller.setRecordFilter(value),
                }, label))),
            el('span', { class: 'hxq-hint' }, `共 ${filtered.length} 条（最多保留 200 条）`),
            el('div', { class: 'hxq-actions hxq-actions-end' },
                button('刷新', { icon: 'fa-rotate', onClick: () => controller.refreshRecords() }),
                button('清空记录', {
                    icon: 'fa-trash-can',
                    className: 'hxq-btn-danger',
                    onClick: () => {
                        if (typeof globalThis.confirm === 'function' && !globalThis.confirm('确定清空全部调用记录？')) return;
                        controller.clearRecords();
                    },
                })));

        const list = el('div', { class: 'hxq-record-list', id: 'hxq-wb-record-list' },
            filtered.length
                ? filtered.map((record) => el('button', {
                    type: 'button',
                    class: `hxq-record-row${record.id === snap.selectedRecordId ? ' hxq-record-selected' : ''}`,
                    'data-record-id': record.id,
                    onclick: () => controller.selectRecord(record.id),
                },
                el('div', { class: 'hxq-record-row-main' },
                    statusBadgeForRecord(record.status),
                    el('span', { class: 'hxq-record-model' }, record.model || '—'),
                    el('span', { class: 'hxq-record-key' }, record.keyLabel || '—')),
                el('div', { class: 'hxq-record-row-meta' },
                    el('span', {}, `${formatDateTime(record.time)} · ${formatMs(record.elapsedMs) || '—'}`),
                    el('span', {}, `${record.totalTokens ?? 0} tok`),
                    record.error ? el('span', { class: 'hxq-err-text' }, record.error) : null)))
                : el('div', { class: 'hxq-empty' }, '暂无调用记录。'));

        return el('div', { class: 'hxq-records-layout' },
            el('div', { class: 'hxq-records-main' }, card('调用记录', 'fa-clock-rotate-left', toolbar, list)),
            el('div', { class: 'hxq-records-side' }, card('记录详情', 'fa-circle-info', renderRecordDetail(selected))));
    }

    /* ------------------------------------------------------------ 网络 */

    function buildNetwork(snap) {
        const upstreamInput = el('input', {
            id: 'hxq-wb-upstream-input',
            class: 'text_pole hxq-grow',
            type: 'text',
            placeholder: GEMINI_API_BASE,
            spellcheck: 'false',
            autocomplete: 'off',
            oninput: (event) => { upstreamDraft = String(event.target.value || ''); },
        });
        upstreamInput.value = upstreamDraft !== null ? upstreamDraft : (snap.settings.internal.upstreamBase || '');

        const upstreamResult = snap.upstreamTest
            ? el('div', { class: `hxq-result ${snap.upstreamTest.ok ? 'hxq-result-ok' : 'hxq-result-err'}` },
                el('div', { class: 'hxq-result-head' },
                    el('i', { class: `fa-solid ${snap.upstreamTest.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}` }),
                    el('span', {}, snap.upstreamTest.ok ? '上游地址可达' : '上游地址不可用'),
                    snap.upstreamTest.status ? el('span', { class: 'hxq-result-meta' }, `HTTP ${snap.upstreamTest.status} · ${formatMs(snap.upstreamTest.elapsed)}`) : null),
                el('div', { class: 'hxq-result-body' }, snap.upstreamTest.message || ''))
            : null;

        const upstreamCard = card('Gemini 上游地址（内置网关）', 'fa-server',
            el('div', { class: 'hxq-hint' },
                '默认使用官方地址 ', el('code', {}, GEMINI_API_BASE),
                '。如果你的网络无法直连 Google，可以在这里填写自建反代 / 中转地址（路径结构与官方一致，以 /v1beta 结尾）。'),
            el('div', { class: 'hxq-row' }, upstreamInput),
            el('div', { class: 'hxq-actions' },
                button('保存地址', {
                    icon: 'fa-floppy-disk',
                    busy: Boolean(snap.state.busy.saving),
                    onClick: () => {
                        const result = controller.setUpstreamBase(upstreamInput.value);
                        if (result?.ok) upstreamDraft = null;
                    },
                }),
                button('测试连接', {
                    icon: 'fa-bolt',
                    className: 'hxq-btn-accent',
                    busy: Boolean(snap.state.busy.upstreamTest),
                    onClick: () => {
                        const result = controller.setUpstreamBase(upstreamInput.value);
                        if (result?.ok) upstreamDraft = null;
                        controller.probeUpstream();
                    },
                })),
            upstreamResult);

        const extInput = el('input', {
            id: 'hxq-wb-ext-url-input',
            class: 'text_pole hxq-grow',
            type: 'text',
            placeholder: 'http://127.0.0.1:18080/v1',
            spellcheck: 'false',
            autocomplete: 'off',
            oninput: (event) => { extUrlDraft = String(event.target.value || ''); },
        });
        extInput.value = extUrlDraft !== null ? extUrlDraft : snap.settings.baseUrl;

        const extKeyInput = el('input', {
            id: 'hxq-wb-ext-key-input',
            class: 'text_pole hxq-grow',
            type: 'password',
            placeholder: '本地 API Key（仅用于探测 / 测试，不保存）',
            autocomplete: 'off',
            spellcheck: 'false',
            oninput: (event) => {
                extKeyDraft = String(event.target.value || '');
                controller.setEphemeralKey(extKeyDraft);
            },
        });
        extKeyInput.value = extKeyDraft;

        const probe = snap.probe;
        const probeNode = probe
            ? el('div', { class: `hxq-result ${probe.ok ? 'hxq-result-ok' : 'hxq-result-err'}` },
                el('div', { class: 'hxq-result-head' },
                    el('i', { class: `fa-solid ${probe.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}` }),
                    el('span', {}, probe.ok ? '外部网关在线' : '外部网关不可用'),
                    probe.elapsed ? el('span', { class: 'hxq-result-meta' }, formatMs(probe.elapsed)) : null),
                el('div', { class: 'hxq-result-body' }, probe.message || ''))
            : null;

        const externalCard = card('外部网关（汇星桥 App）', 'fa-mobile-screen-button',
            el('div', { class: 'hxq-hint' },
                '手机或电脑上运行汇星桥 App 并启动服务后，填 App 概览页显示的地址：本机为 ', el('code', {}, 'http://127.0.0.1:18080/v1'),
                '，跨设备先在 App 打开「局域网访问」，改用形如 ', el('code', {}, 'http://192.168.x.x:18080/v1'), ' 的地址。探测通过酒馆服务端转发，不涉及跨域。'),
            el('div', { class: 'hxq-row' }, extInput),
            el('div', { class: 'hxq-row' }, extKeyInput),
            el('div', { class: 'hxq-actions' },
                button('保存地址', {
                    icon: 'fa-floppy-disk',
                    onClick: () => {
                        const result = controller.saveExternalAddress(extInput.value);
                        if (result?.ok) extUrlDraft = null;
                    },
                }),
                button('探测外部网关', {
                    icon: 'fa-satellite-dish',
                    className: 'hxq-btn-accent',
                    busy: Boolean(snap.state.busy.probe),
                    onClick: () => {
                        const result = controller.saveExternalAddress(extInput.value);
                        if (result?.ok) extUrlDraft = null;
                        controller.probeExternal();
                    },
                })),
            probeNode);

        const proxyGuideCard = card('怎么反代？三步搭好自己的 Gemini 反代', 'fa-shield-halved',
            el('div', { class: 'hxq-hint' },
                '电脑已开系统代理 / VPN（浏览器能打开 Google）时，内置网关可以直接连官方地址，不需要反代。',
                '如果无法直连，选下面任一模板部署（反代只是把请求转发给 generativelanguage.googleapis.com，必须带 CORS 响应头且不缓冲流式输出），再把地址填到上面的「Gemini 上游地址」并点「测试连接」。'),
            el('ol', { class: 'hxq-proxy-steps' },
                el('li', {}, '复制一个模板，部署到 Cloudflare 或你自己的服务器，记下它的地址（如 ', el('code', {}, 'https://gemini.example.com'), ' 或 ', el('code', {}, 'https://hxq-gemini.xxx.workers.dev'), '）。'),
                el('li', {}, '把地址粘贴到上方「Gemini 上游地址」→ 点「保存地址」→ 点「测试连接」，看到「上游地址可达」即可。'),
                el('li', {}, '回到「概览」点「接入酒馆」，在酒馆的模型下拉框里选任意 ', el('code', {}, 'ai-'), ' 模型开始聊天。')),
            el('div', { class: 'hxq-hint hxq-warn-text' },
                '安全提醒：反代会经手你的 API Key。请自己部署，不要把 Key 交给来路不明的公共反代；反代地址只保存在本机酒馆设置中。'),
            ...REVERSE_PROXY_TEMPLATES.map((tpl) => el('details', { class: 'hxq-proxy-tpl', 'data-template': tpl.id },
                el('summary', {},
                    el('b', {}, tpl.title),
                    el('span', {
                        class: 'hxq-proxy-copy',
                        role: 'button',
                        tabindex: '0',
                        onclick: (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            controller.copyText(tpl.code, `已复制：${tpl.title}`);
                        },
                    }, el('i', { class: 'fa-solid fa-copy' }), ' 复制')),
                el('div', { class: 'hxq-hint' }, tpl.summary),
                el('pre', { class: 'hxq-code', 'data-template-code': tpl.id }, tpl.code))));

        const compareRows = [
            ['网关与渠道', '本地服务，ai- / pg- / ver- / rb- 全部渠道', '页面内引擎，仅 ai- 渠道（Gemini API 免费 Key）', '连接 App，全部渠道与 APK 的代理设置'],
            ['后台运行', '需要 App 前台服务与系统悬浮球', '不需要，酒馆页面开着，网关就在运行', '需要 App 保持运行'],
            ['账号登录 / 提取', '内置 WebView 登录，自动提取 Cookie / Key', '同源策略限制：打开 AI Studio 窗口 + 剪贴板 / 手动粘贴', '由 App 完成'],
            ['访问 Google', '内置 sing-box 网络代理（Clash 订阅、节点测速等）', '用电脑的系统代理 / VPN，或本页填写的自建反代地址', '由 App 的网络代理完成'],
            ['模型与额度', '模型目录、渠道余额、模型详情与限额', 'ai- 模型目录、每个 Key × 模型的 RPM / TPM / RPD 与冷却', '外部模型列表由插件探测'],
            ['调用记录', '完整记录、多轮上游尝试与抓包', '本机最多 200 条（含耗时、tokens、尝试的 Key、请求 / 响应预览）', '内置走插件记录；App 渠道的记录在 App 内查看'],
            ['悬浮窗', '系统级悬浮球', '页面内悬浮窗：开关、大小、透明度、拖动、收起', '同左'],
        ];
        const compareTable = el('table', { class: 'hxq-compare' },
            el('thead', {}, el('tr', {},
                el('th', {}, '功能'),
                el('th', {}, '软件版（APK）'),
                el('th', {}, '插件 · 内置网关'),
                el('th', {}, '插件 · 外部网关（APK）'))),
            el('tbody', {}, compareRows.map((row) => el('tr', {}, row.map((cell, index) => (index === 0 ? el('th', {}, cell) : el('td', {}, cell)))))));

        const noticeCard = card('参考软件版：能力对照（APK 与插件）', 'fa-table-list',
            el('div', { class: 'hxq-table-wrap' }, compareTable),
            el('div', { class: 'hxq-notice' },
                el('b', {}, '浏览器沙箱做不到、也不打算假装能做到的部分'),
                el('ul', {},
                    el('li', {}, '网络代理：APK 的 40 MB 安装包里约 26.6 MB 是 sing-box 的 libbox.so（VPN 内核），浏览器扩展不能创建 VPN、不能导入 Clash / Hysteria2 订阅、也不能修改系统代理；插件用「系统代理或自建反代」替代，需要完全一致的代理体验时请用外部网关（APK）模式。'),
                    el('li', {}, 'pg- / ver- / rb- 渠道与网页自动提取账号：依赖 Android WebView 注入签名、Google 登录 Cookie 和回环 OAuth，浏览器同源策略禁止扩展读取 Google 页面，因此内置网关只做 ai- 渠道。'),
                    el('li', {}, '外部网关（APK）模式下，APK 仍是网关和代理本体；插件负责在酒馆里提供魔法棒入口、工作台、模型 / 记录展示、悬浮窗与一键接入，能力与软件版一致。'))));

        return [upstreamCard, proxyGuideCard, externalCard, noticeCard];
    }

    /* ------------------------------------------------------------ 设置 */

    function buildSettings(snap) {
        const conn = snap.connection || {};
        const float = snap.settings.floating;
        const internal = snap.settings.gatewayMode !== 'external';
        const targetText = snap.target === 'internal' ? '内置网关' : snap.target === 'external' ? '外部网关（APK）' : '未接入汇星桥';

        const accessCard = card('接入酒馆', 'fa-plug-circle-check',
            kv('扩展运行模式', snap.mode === 'native' ? '原生 Provider（Custom Providers API）' : snap.mode === 'compat' ? '兼容模式（内置 Custom 连接）' : '未激活'),
            kv('当前连接', targetText),
            kv('连接地址', conn.customUrl ? displayUrl(conn.customUrl) : '—'),
            kv('当前模型', conn.customModel || snap.settings.model || '未设置'),
            el('div', { class: 'hxq-actions' },
                button(snap.target ? '重新接入当前模式' : (internal ? '接入内置网关' : '接入外部网关'), {
                    icon: 'fa-wand-magic-sparkles',
                    id: 'hxq-wb-connect-settings',
                    className: 'hxq-btn-primary',
                    busy: Boolean(snap.state.busy.select),
                    onClick: () => controller.connectTarget(),
                }),
                button('打开酒馆 API 连接', { icon: 'fa-arrow-up-right-from-square', onClick: () => controller.openApiPanel() })),
            el('div', { class: 'hxq-hint' },
                internal
                    ? '内置网关模式不需要在酒馆的「API Key」里填任何东西；选中「汇星桥」后酒馆会自动从扩展拿到 ai- 模型列表。'
                    : '外部网关模式需要在酒馆的「API Key」里填写 App 概览页的本地 API Key，并点击 Connect。'));

        const thinkingSelect = el('select', {
            class: 'text_pole hxq-grow',
            id: 'hxq-wb-thinking',
            onchange: (event) => controller.setThinking(event.target.value),
        }, THINKING_LEVELS.map((level) => el('option', { value: level.value }, level.label)));
        thinkingSelect.value = snap.settings.thinking || '';
        const levelInfo = THINKING_LEVELS.find((item) => item.value === (snap.settings.thinking || '')) || THINKING_LEVELS[0];

        const thinkingCard = card('思考等级', 'fa-brain',
            el('div', { class: 'hxq-row' }, thinkingSelect),
            el('div', { class: 'hxq-hint' }, `当前：${levelInfo.label} —— ${levelInfo.hint}。实现方式：在模型 ID 末尾追加 -minimal / -low / -medium / -high / -xhigh，内置网关会转成 reasoning_effort；不支持的等级会被忽略。`));

        const widthLabel = el('span', { class: 'hxq-slider-value' }, `${float.width}px`);
        const widthSlider = el('input', {
            type: 'range',
            class: 'hxq-slider',
            id: 'hxq-wb-float-width',
            min: '220',
            max: '460',
            step: '10',
            value: String(float.width),
            oninput: (event) => {
                const width = Number(event.target.value) || float.width;
                widthLabel.textContent = `${width}px`;
                controller.setFloating({ width });
            },
        });
        const opacityLabel = el('span', { class: 'hxq-slider-value' }, `${Math.round(float.opacity * 100)}%`);
        const opacitySlider = el('input', {
            type: 'range',
            class: 'hxq-slider',
            id: 'hxq-wb-float-opacity',
            min: '30',
            max: '100',
            step: '5',
            value: String(Math.round(float.opacity * 100)),
            oninput: (event) => {
                const percent = Number(event.target.value) || Math.round(float.opacity * 100);
                opacityLabel.textContent = `${percent}%`;
                controller.setFloating({ opacity: percent / 100 });
            },
        });
        const floatToggle = el('input', {
            type: 'checkbox',
            id: 'hxq-wb-float-enabled',
            checked: float.enabled ? true : undefined,
            onchange: (event) => controller.setFloating({ enabled: Boolean(event.target.checked) }),
        });

        const floatingCard = card('悬浮窗', 'fa-window-restore',
            el('div', { class: 'hxq-hint' }, '在酒馆页面右下角显示汇星桥悬浮窗：查看网关状态、今日请求、成功率、可用 Key 与当前模型，可拖动、可收起为悬浮球；停止后不显示。'),
            el('label', { class: 'checkbox_label hxq-float-switch' }, floatToggle, el('span', {}, '显示悬浮窗')),
            el('div', { class: 'hxq-slider-row' },
                el('span', { class: 'hxq-slider-label' }, '大小'),
                widthSlider,
                widthLabel),
            el('div', { class: 'hxq-slider-row' },
                el('span', { class: 'hxq-slider-label' }, '透明度'),
                opacitySlider,
                opacityLabel),
            el('div', { class: 'hxq-actions' },
                button(float.collapsed ? '展开悬浮窗' : '收起为悬浮球', {
                    icon: 'fa-compress',
                    onClick: () => controller.setFloating({ collapsed: !float.collapsed }),
                }),
                button('重置位置', {
                    icon: 'fa-arrows-to-dot',
                    onClick: () => controller.setFloating({ x: null, y: null }),
                })));

        const diagText = controller.getDiagnosticsText();
        const diagCard = el('details', { class: 'hxq-card hxq-details' },
            el('summary', {}, el('i', { class: 'fa-solid fa-stethoscope' }), el('span', {}, '诊断信息')),
            el('pre', { class: 'hxq-pre', id: 'hxq-wb-diag' }, diagText),
            el('div', { class: 'hxq-actions' },
                button('复制诊断信息', { icon: 'fa-copy', onClick: () => controller.copyDiagnostics() })));

        const footer = el('div', { class: 'hxq-footer' },
            el('span', {}, `汇星桥扩展 v${VERSION}`),
            el('span', { class: 'hxq-footer-links' },
                link(MAIN_REPO_URL, '汇星桥 App 源码'),
                ' · ',
                link(EXTENSION_REPO_URL, '扩展仓库'),
                ' · ',
                link(`${EXTENSION_REPO_URL}/issues`, '反馈问题')));

        return [accessCard, thinkingCard, floatingCard, diagCard, footer];
    }

    /* ------------------------------------------------------------ 渲染与更新 */

    function renderBody(snap) {
        if (!body) return;
        let nodes;
        if (tab === 'keys') nodes = buildKeys(snap);
        else if (tab === 'browser') nodes = buildBrowser(snap);
        else if (tab === 'models') nodes = buildModels(snap);
        else if (tab === 'records') nodes = buildRecords(snap);
        else if (tab === 'network') nodes = buildNetwork(snap);
        else if (tab === 'settings') nodes = buildSettings(snap);
        else nodes = buildOverview(snap);
        const list = Array.isArray(nodes) ? nodes : [nodes];
        body.replaceChildren(...list.flat(Infinity).filter((node) => node !== null && node !== undefined && node !== false));
        for (const buttonNode of tabsBar?.children || []) {
            const isActive = buttonNode.getAttribute?.('data-tab') === tab;
            buttonNode.classList.toggle('hxq-wb-tab-active', isActive);
            buttonNode.setAttribute?.('aria-selected', isActive ? 'true' : 'false');
        }
    }

    function update() {
        if (!root) return;
        const snap = controller.getSnapshot();
        root.hidden = !open;
        root.style.display = open ? '' : 'none';
        if (!open) return;
        updateHeader(snap);

        const active = document.activeElement;
        const typing = active && panel && typeof panel.contains === 'function'
            && panel.contains(active) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName);
        if (typing) {
            pendingRender = true;
            return;
        }
        // 浏览器页保持 DOM 稳定：定时刷新 / Key 池变化时不要重建 iframe（否则页面会被重载）。
        const signature = tab === 'browser' ? 'browser' : `${tab}|${snap.version}`;
        if (tab === 'browser' && renderedSignature === 'browser') {
            pendingRender = false;
            return;
        }
        if (signature === renderedSignature && !pendingRender) return;
        pendingRender = false;
        renderBody(snap);
        renderedSignature = signature;
    }

    function openWorkbench(nextTab) {
        if (!mount()) return;
        open = true;
        if (nextTab && VIEWS.some((item) => item.id === nextTab)) {
            tab = nextTab;
            if (!SUB_PAGES[tab]) lastRootTab = tab;
        }
        keyDraft = '';
        importOpen = false;
        importDraft = '';
        upstreamDraft = null;
        extUrlDraft = null;
        renderedSignature = '';
        pendingRender = false;
        update();
    }

    function closeWorkbench() {
        open = false;
        pendingRender = false;
        if (root) {
            root.hidden = true;
            root.style.display = 'none';
        }
    }

    function tick() {
        if (!open || !root) return;
        const nodes = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('[data-until]') : [];
        for (const node of nodes) {
            const until = Number(node.getAttribute?.('data-until'));
            const text = fmtRemaining(until);
            if (node.classList?.contains('hxq-countdown')) {
                node.textContent = text ? `冷却中 ${text}` : '冷却结束';
            } else {
                node.textContent = text || '可重试';
            }
        }
    }

    function destroy() {
        closeWorkbench();
        if (keydownHandler && typeof document.removeEventListener === 'function') {
            document.removeEventListener('keydown', keydownHandler);
        }
        keydownHandler = null;
        if (root) {
            root.remove();
            root = null;
        }
        const old = document.getElementById('hxq-workbench');
        if (old) old.remove();
        panel = null;
        body = null;
        tabsBar = null;
        headerChips = null;
        renderedSignature = '';
    }

    return {
        mount,
        update,
        tick,
        open: openWorkbench,
        close: closeWorkbench,
        switchTab,
        isOpen: () => open,
        destroy,
    };
}
