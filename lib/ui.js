/**
 * 汇星桥 SillyTavern 扩展 · 管理面板与 Provider 卡片
 *
 * 面板挂载在酒馆「扩展」设置栏里，提供：
 * 网关地址、模式检测、一键接入、临时密钥验证、模型目录搜索与默认模型、
 * 思考等级、真实测试对话、诊断信息。所有状态都来自控制器，UI 不直接读写酒馆设置。
 */

import {
    DEFAULT_BASE_URL,
    EXTENSION_REPO_URL,
    MAIN_REPO_URL,
    MODEL_GROUPS,
    THINKING_LEVELS,
    VERSION,
    formatMs,
} from './config.js';

const LOGO_SVG = `
<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path d="M9 30c5.5-9.5 24.5-9.5 30 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M11 35h26" fill="none" stroke="#ffffff" stroke-opacity=".85" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M15 30.5V35M24 26.6V35M33 30.5V35" fill="none" stroke="#ffffff" stroke-opacity=".9" stroke-width="2" stroke-linecap="round"/>
    <path d="M24 11.5l1.9 3.8 4.2.6-3 3 .7 4.2L24 21.2l-3.8 1.9.7-4.2-3-3 4.2-.6z" fill="#FFE08A"/>
</svg>`;

function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value; // 仅用于静态 SVG 常量
        else if (key.startsWith('on') && typeof value === 'function') {
            node.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (value === true) node.setAttribute(key, '');
        else node.setAttribute(key, String(value));
    }
    for (const child of children.flat(Infinity)) {
        if (child === undefined || child === null || child === false) continue;
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
}

function logo(extraClass = '') {
    const span = el('span', { class: `hxq-logo ${extraClass}`.trim(), html: LOGO_SVG });
    return span;
}

function link(url, text) {
    return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'hxq-link' }, text);
}

/**
 * @param {any} controller 由 index.js 提供的控制器
 */
export function createUi(controller) {
    let drawer = null;
    let renderedModelsVersion = -1;
    let renderedTestVersion = -1;
    let renderedDiag = '';

    const nodes = {};

    /* ---------------------------------------------------------------- 构建 */

    function buildUrlCard() {
        nodes.urlInput = el('input', {
            id: 'hxq-url-input',
            class: 'text_pole hxq-grow',
            type: 'text',
            placeholder: DEFAULT_BASE_URL,
            spellcheck: 'false',
            autocomplete: 'off',
        });
        nodes.saveUrlBtn = el('button', {
            id: 'hxq-save-url',
            type: 'button',
            class: 'menu_button hxq-btn',
            onclick: () => controller.saveAddressFromInput(),
        }, '保存');
        nodes.probeBtn = el('button', {
            id: 'hxq-probe',
            type: 'button',
            class: 'menu_button hxq-btn hxq-btn-accent',
            onclick: () => controller.probeFromInput(),
        }, el('i', { class: 'fa-solid fa-bolt' }), ' 检测');

        nodes.addressError = el('div', { id: 'hxq-address-error', class: 'hxq-error', hidden: true });

        return el('div', { class: 'hxq-card' },
            el('div', { class: 'hxq-card-title' }, el('i', { class: 'fa-solid fa-satellite-dish' }), ' 网关地址'),
            el('div', { class: 'hxq-row' }, nodes.urlInput, nodes.saveUrlBtn, nodes.probeBtn),
            nodes.addressError,
            el('div', { class: 'hxq-hint' },
                '本机使用 ', el('code', {}, '127.0.0.1'), '；手机与酒馆不在同一台设备时，先在汇星桥 App 打开「局域网访问」，再填 App 概览页显示的地址（形如 ',
                el('code', {}, 'http://192.168.x.x:18080/v1'), '）。'),
        );
    }

    function buildNativeConnectCard() {
        nodes.nativeDot = el('span', { class: 'hxq-dot hxq-dot-idle' });
        nodes.nativeState = el('span', {}, '未选中「汇星桥」');
        nodes.selectNativeBtn = el('button', {
            id: 'hxq-select-native',
            type: 'button',
            class: 'menu_button hxq-btn hxq-btn-primary',
            onclick: () => controller.selectNative(),
        }, el('i', { class: 'fa-solid fa-wand-magic-sparkles' }), ' 一键选中「汇星桥」');
        nodes.openApiBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn',
            onclick: () => controller.openApiPanel(),
        }, el('i', { class: 'fa-solid fa-plug' }), ' 前往 API 连接');

        return el('div', { class: 'hxq-card', id: 'hxq-connect-card' },
            el('div', { class: 'hxq-card-title' }, el('i', { class: 'fa-solid fa-plug-circle-check' }), ' 接入酒馆 ', el('span', { class: 'hxq-tag' }, '原生 Provider')),
            el('div', { class: 'hxq-status-line' }, nodes.nativeDot, nodes.nativeState),
            el('div', { class: 'hxq-actions' }, nodes.selectNativeBtn, nodes.openApiBtn),
            el('ol', { class: 'hxq-steps' },
                el('li', {}, '手机打开汇星桥 App，启动本地服务，在概览页复制「本地 API Key」。'),
                el('li', {}, '点击上方「一键选中『汇星桥』」，在弹出的 API 连接页把 Key 粘贴到「API Key」，点击 '),
                el('code', {}, 'Connect'), el('span', {}, '。'),
                el('li', {}, '连接成功后，在模型下拉框选择模型；也可以在本面板下方把常用模型设为默认。'),
            ),
            el('div', { class: 'hxq-hint' }, '如果酒馆询问是否通过 HTTP 发送密钥，本机回环地址可确认；跨设备请确保在可信局域网内。'),
        );
    }

    function buildCompatConnectCard() {
        nodes.compatDot = el('span', { class: 'hxq-dot hxq-dot-idle' });
        nodes.compatState = el('span', {}, '尚未写入 Custom 连接');
        nodes.applyCompatBtn = el('button', {
            id: 'hxq-apply-compat',
            type: 'button',
            class: 'menu_button hxq-btn hxq-btn-primary',
            onclick: () => controller.applyCompat(),
        }, el('i', { class: 'fa-solid fa-wand-magic-sparkles' }), ' 一键写入 Custom 连接');
        nodes.openApiBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn',
            onclick: () => controller.openApiPanel(),
        }, el('i', { class: 'fa-solid fa-plug' }), ' 前往 API 连接');

        return el('div', { class: 'hxq-card', id: 'hxq-connect-card' },
            el('div', { class: 'hxq-card-title' }, el('i', { class: 'fa-solid fa-plug' }), ' 接入酒馆 ', el('span', { class: 'hxq-tag' }, '兼容模式')),
            el('div', { class: 'hxq-banner hxq-banner-inline' },
                '当前酒馆版本不支持 Custom Providers API（需要 1.20.0+），已自动切换为兼容模式：把汇星桥写入酒馆内置的 Custom (OpenAI-compatible) 连接。功能完整可用，只是没有独立的「汇星桥」选项。'),
            el('div', { class: 'hxq-status-line' }, nodes.compatDot, nodes.compatState),
            el('div', { class: 'hxq-actions' }, nodes.applyCompatBtn, nodes.openApiBtn),
            el('ol', { class: 'hxq-steps' },
                el('li', {}, '点击上方「一键写入 Custom 连接」，自动把接口地址、参数过滤与默认模型写入内置 Custom 连接。'),
                el('li', {}, '在弹出的 API 连接页把本地 API Key 粘贴到「Custom API Key」，点击 '),
                el('code', {}, 'Connect'), el('span', {}, '。'),
                el('li', {}, '连接成功后，在模型下拉框选择模型开始对话。'),
            ),
        );
    }

    function buildKeyCard() {
        nodes.keyInput = el('input', {
            id: 'hxq-key-input',
            class: 'text_pole hxq-grow',
            type: 'password',
            placeholder: '粘贴本地 API Key（仅本页检测使用，不保存）',
            autocomplete: 'off',
            spellcheck: 'false',
            oninput: (event) => controller.setEphemeralKey(event.target.value),
        });
        nodes.toggleKeyBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn hxq-icon-btn',
            title: '显示 / 隐藏密钥',
            onclick: () => {
                nodes.keyInput.type = nodes.keyInput.type === 'password' ? 'text' : 'password';
                nodes.toggleKeyBtn.replaceChildren(el('i', { class: nodes.keyInput.type === 'password' ? 'fa-solid fa-eye' : 'fa-solid fa-eye-slash' }));
            },
        }, el('i', { class: 'fa-solid fa-eye' }));
        nodes.clearKeyBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn hxq-icon-btn',
            title: '清除密钥',
            onclick: () => {
                nodes.keyInput.value = '';
                controller.setEphemeralKey('');
                controller.refreshKeyStatus('已清除页面内的临时密钥。', 'idle');
            },
        }, el('i', { class: 'fa-solid fa-eraser' }));
        nodes.fetchModelsBtn = el('button', {
            id: 'hxq-fetch-models',
            type: 'button',
            class: 'menu_button hxq-btn hxq-btn-accent',
            onclick: () => controller.fetchModels(),
        }, el('i', { class: 'fa-solid fa-list-check' }), ' 验证密钥并拉取模型');
        nodes.keyStatusDot = el('span', { class: 'hxq-dot hxq-dot-idle' });
        nodes.keyStatusText = el('span', {}, '尚未检测');

        return el('div', { class: 'hxq-card' },
            el('div', { class: 'hxq-card-title' },
                el('i', { class: 'fa-solid fa-key' }), ' 密钥与模型 ', el('span', { class: 'hxq-tag' }, '仅本页检测使用')),
            el('div', { class: 'hxq-hint' },
                '正式聊天用的密钥由酒馆保存在密钥库（在「API 连接」里设置）；这里的输入框只用于本面板的检测、拉取模型列表和测试对话，不写入设置、不进入聊天记录。'),
            el('div', { class: 'hxq-row' }, nodes.keyInput, nodes.toggleKeyBtn, nodes.clearKeyBtn),
            el('div', { class: 'hxq-row' }, nodes.fetchModelsBtn),
            el('div', { class: 'hxq-status-line' }, nodes.keyStatusDot, nodes.keyStatusText),
        );
    }

    function buildModelCard() {
        nodes.modelCount = el('span', { class: 'hxq-count', id: 'hxq-model-count' }, '0');
        nodes.modelSearch = el('input', {
            id: 'hxq-model-search',
            class: 'text_pole hxq-grow',
            type: 'search',
            placeholder: '搜索模型 ID（如 gemini-4、flash、pro、ai-）',
            autocomplete: 'off',
            spellcheck: 'false',
            oninput: () => renderModels(),
        });
        nodes.defaultModel = el('div', { id: 'hxq-default-model', class: 'hxq-hint' });
        nodes.modelGroups = el('div', { id: 'hxq-model-groups', class: 'hxq-model-groups' });

        return el('div', { class: 'hxq-card' },
            el('div', { class: 'hxq-card-title' },
                el('i', { class: 'fa-solid fa-layer-group' }), ' 模型目录 ', nodes.modelCount),
            el('div', { class: 'hxq-row' }, nodes.modelSearch),
            nodes.defaultModel,
            nodes.modelGroups,
        );
    }

    function buildThinkingCard() {
        nodes.thinkingSelect = el('select', {
            id: 'hxq-thinking-select',
            class: 'text_pole hxq-grow',
            onchange: (event) => controller.setThinking(event.target.value),
        }, THINKING_LEVELS.map((level) => el('option', { value: level.value }, level.label)));
        nodes.thinkingHint = el('div', { class: 'hxq-hint' });

        return el('div', { class: 'hxq-card' },
            el('div', { class: 'hxq-card-title' }, el('i', { class: 'fa-solid fa-brain' }), ' 思考等级'),
            el('div', { class: 'hxq-row' }, nodes.thinkingSelect),
            nodes.thinkingHint,
            el('div', { class: 'hxq-hint' },
                '实现方式：请求时在模型 ID 末尾追加 ', el('code', {}, '-minimal / -low / -medium / -high / -xhigh'),
                '。仅对支持思考等级的模型有效，不支持的模型会返回 Unknown model —— 此时改回「默认」即可。'),
        );
    }

    function buildTestCard() {
        nodes.testBtn = el('button', {
            id: 'hxq-test-btn',
            type: 'button',
            class: 'menu_button hxq-btn hxq-btn-primary',
            onclick: () => controller.runTest(),
        }, el('i', { class: 'fa-solid fa-bolt-lightning' }), ' 发送测试消息');
        nodes.testModel = el('span', { id: 'hxq-test-model', class: 'hxq-tag' }, '未选模型');
        nodes.testResult = el('div', { id: 'hxq-test-result', class: 'hxq-result', hidden: true });

        return el('div', { class: 'hxq-card' },
            el('div', { class: 'hxq-card-title' }, el('i', { class: 'fa-solid fa-paper-plane' }), ' 测试对话'),
            el('div', { class: 'hxq-hint' },
                '用上方填写的临时密钥，向默认模型（未选时取模型目录里第一个匹配的模型）发送一条很短的测试消息，验证密钥、模型与上游链路。请求只发这一次，不写入聊天记录。'),
            el('div', { class: 'hxq-row' }, nodes.testBtn, nodes.testModel),
            nodes.testResult,
        );
    }

    function buildDiagnosticsCard() {
        nodes.diagPre = el('pre', { id: 'hxq-diag', class: 'hxq-pre' });
        nodes.copyDiagBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn',
            onclick: () => controller.copyDiagnostics(),
        }, el('i', { class: 'fa-solid fa-copy' }), ' 复制诊断信息');

        return el('details', { class: 'hxq-card hxq-details' },
            el('summary', {}, el('i', { class: 'fa-solid fa-stethoscope' }), ' 诊断信息'),
            nodes.diagPre,
            el('div', { class: 'hxq-row' }, nodes.copyDiagBtn),
        );
    }

    function buildFooter() {
        return el('div', { class: 'hxq-footer' },
            el('span', {}, `汇星桥扩展 v${VERSION}`),
            el('span', { class: 'hxq-footer-links' },
                link(MAIN_REPO_URL, '汇星桥 App 源码'),
                ' · ',
                link(EXTENSION_REPO_URL, '扩展仓库'),
                ' · ',
                link(`${EXTENSION_REPO_URL}/issues`, '反馈问题'),
            ),
        );
    }

    /** 构建整个抽屉（只执行一次）。 */
    function buildDrawer() {
        const state = controller.getState();
        const title = el('div', { class: 'hxq-header-text' },
            el('b', {}, '汇星桥'),
            el('small', { class: 'hxq-header-sub' },
                '本地 Gemini 网关 ',
                nodes.headerDot = el('span', { class: 'hxq-dot hxq-dot-idle' }),
                nodes.headerStatus = el('span', {}, '待检测'),
            ),
        );
        const header = el('div', { class: 'inline-drawer-toggle inline-drawer-header hxq-header' },
            logo('hxq-logo-md'),
            title,
            el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
        );

        nodes.modeBanner = el('div', { class: 'hxq-banner', id: 'hxq-mode-banner' });

        const connectCard = state.mode === 'compat' ? buildCompatConnectCard() : buildNativeConnectCard();

        nodes.content = el('div', { class: 'inline-drawer-content hxq-content' },
            el('div', { class: 'hxq-panel' },
                nodes.modeBanner,
                buildUrlCard(),
                connectCard,
                buildKeyCard(),
                buildModelCard(),
                buildThinkingCard(),
                buildTestCard(),
                buildDiagnosticsCard(),
                buildFooter(),
            ),
        );

        const root = el('div', { class: 'inline-drawer hxq-drawer', id: 'hxq-drawer' }, header, nodes.content);

        // 首次展开时自动做一次无密钥探测（仅检测在线状态）。
        header.addEventListener('click', () => {
            setTimeout(() => {
                const visible = nodes.content && nodes.content.offsetParent !== null;
                const s = controller.getState();
                if (visible && !s.autoProbed && !s.busy.probe) {
                    s.autoProbed = true;
                    controller.probeFromInput({ silent: true });
                }
            }, 420);
        });

        return root;
    }

    /* ---------------------------------------------------------------- 挂载 */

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

        const settings = controller.settings();
        nodes.urlInput.value = settings.baseUrl;
        nodes.thinkingSelect.value = settings.thinking;
        renderedModelsVersion = -1;
        renderedTestVersion = -1;
        renderedDiag = '';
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

    /** 打开扩展设置里的汇星桥抽屉并滚到可见位置。 */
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
        if (!controller.getState().autoProbed) {
            controller.getState().autoProbed = true;
            controller.probeFromInput({ silent: true });
        }
    }

    /* ------------------------------------------------------------ 动态渲染 */

    function setBanner(text, tone = 'info') {
        if (!nodes.modeBanner) return;
        nodes.modeBanner.className = `hxq-banner hxq-banner-${tone}`;
        nodes.modeBanner.textContent = text;
    }

    function dotClassFor(tone) {
        if (tone === 'ok') return 'hxq-dot hxq-dot-ok';
        if (tone === 'warn') return 'hxq-dot hxq-dot-warn';
        if (tone === 'error') return 'hxq-dot hxq-dot-err';
        if (tone === 'busy') return 'hxq-dot hxq-dot-busy';
        return 'hxq-dot hxq-dot-idle';
    }

    function setStatusLine(dotEl, textEl, tone, text) {
        if (dotEl) dotEl.className = dotClassFor(tone);
        if (textEl) textEl.textContent = text;
    }

    function renderModels() {
        if (!nodes.modelGroups) return;
        const state = controller.getState();
        const settings = controller.settings();
        const favorite = settings.model || '';
        const models = state.models || [];

        if (nodes.modelCount) nodes.modelCount.textContent = String(models.length);
        if (nodes.defaultModel) {
            nodes.defaultModel.textContent = favorite
                ? `默认模型：${favorite}（点击下方任意模型可更换；新请求生效）`
                : '默认模型：未选择（点击下方任意模型设为默认；未选择时酒馆会使用模型下拉框里的当前值）';
        }
        if (nodes.testModel) {
            const target = controller.resolveTestModel?.() || favorite || '';
            nodes.testModel.textContent = target ? `测试模型：${target}` : '测试模型：未选择';
        }

        const query = (nodes.modelSearch?.value || '').trim().toLowerCase();
        const buckets = new Map(MODEL_GROUPS.map((group) => [group.id, []]));
        for (const id of models) {
            const group = MODEL_GROUPS.find((item) => item.prefix && id.startsWith(item.prefix)) || MODEL_GROUPS[MODEL_GROUPS.length - 1];
            buckets.get(group.id).push(id);
        }

        const frag = document.createDocumentFragment();
        let shown = 0;

        if (!models.length) {
            frag.append(el('div', { class: 'hxq-empty' },
                '还没有模型目录。点击上方「验证密钥并拉取模型」，即可从汇星桥读取当前各渠道可用的模型。'));
        } else {
            for (const group of MODEL_GROUPS) {
                const all = buckets.get(group.id);
                if (!all.length) continue;
                const filtered = query
                    ? all.filter((id) => id.toLowerCase().includes(query) || group.title.toLowerCase().includes(query))
                    : all;
                if (!filtered.length) continue;
                shown += filtered.length;

                const chips = filtered.map((id) => {
                    const selected = id === favorite;
                    const chip = el('button', {
                        type: 'button',
                        class: `hxq-chip${selected ? ' hxq-chip-selected' : ''}`,
                        title: selected ? '当前默认模型' : '点击设为默认模型',
                        'aria-pressed': selected ? 'true' : 'false',
                        onclick: () => controller.setFavoriteModel(id),
                    },
                    el('span', { class: 'hxq-chip-id' }, id),
                    selected ? el('i', { class: 'fa-solid fa-star' }) : null);
                    return chip;
                });

                frag.append(el('div', { class: 'hxq-group' },
                    el('div', { class: 'hxq-group-head' },
                        el('span', { class: 'hxq-group-title' }, group.title),
                        el('span', { class: 'hxq-group-hint' }, group.hint),
                        el('span', { class: 'hxq-group-count' }, String(filtered.length)),
                    ),
                    el('div', { class: 'hxq-chips' }, chips),
                ));
            }
            if (!shown) {
                frag.append(el('div', { class: 'hxq-empty' }, `没有匹配「${query}」的模型，换个关键词试试。`));
            }
        }

        nodes.modelGroups.replaceChildren(frag);
        renderedModelsVersion = state.modelsVersion;
    }

    function renderTestResult() {
        if (!nodes.testResult) return;
        const state = controller.getState();
        const result = state.testResult;
        if (!result) {
            nodes.testResult.hidden = true;
            nodes.testResult.replaceChildren();
            renderedTestVersion = state.testVersion;
            return;
        }
        nodes.testResult.hidden = false;
        nodes.testResult.className = `hxq-result ${result.ok ? 'hxq-result-ok' : 'hxq-result-err'}`;
        const head = el('div', { class: 'hxq-result-head' },
            el('i', { class: `fa-solid ${result.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}` }),
            el('span', {}, result.ok ? '测试成功' : '测试失败'),
            el('span', { class: 'hxq-result-meta' },
                result.model ? `模型 ${result.model}` : '',
                result.elapsed ? ` · ${formatMs(result.elapsed)}` : '',
                result.status ? ` · HTTP ${result.status}` : '',
            ),
        );
        const body = el('div', { class: 'hxq-result-body' }, result.content || result.message || '');
        const children = [head, body];
        if (result.usage && (result.usage.prompt_tokens || result.usage.completion_tokens)) {
            children.push(el('div', { class: 'hxq-result-usage' },
                `tokens：输入 ${result.usage.prompt_tokens ?? '?'} / 输出 ${result.usage.completion_tokens ?? '?'}`));
        }
        nodes.testResult.replaceChildren(...children);
        renderedTestVersion = state.testVersion;
    }

    function updateConnectSection(state) {
        if (state.mode === 'native') {
            const selected = state.nativeSelected;
            nodes.nativeDot.className = selected ? 'hxq-dot hxq-dot-ok' : 'hxq-dot hxq-dot-idle';
            nodes.nativeState.textContent = selected
                ? '已选中「汇星桥」：在 API 连接页粘贴密钥并点击 Connect 即可。'
                : '未选中「汇星桥」：点击下方按钮自动切换；也可以在 API 连接的 Chat Completion Source 里手动选择。';
        } else if (state.mode === 'compat') {
            const selected = state.compatSelected;
            nodes.compatDot.className = selected ? 'hxq-dot hxq-dot-ok' : 'hxq-dot hxq-dot-warn';
            nodes.compatState.textContent = selected
                ? '当前 Custom 连接已指向汇星桥；如还没填写密钥，请在 API 连接页粘贴并点击 Connect。'
                : '尚未接入：点击下方按钮把网关地址写入内置 Custom 连接。';
        }
    }

    /** 刷新全部动态状态（不重建输入框，保持焦点与输入内容）。 */
    function update() {
        if (!drawer || !nodes.content) return;
        const state = controller.getState();
        const settings = controller.settings();

        // 模式说明
        if (state.mode === 'native') {
            setBanner(
                `运行模式：原生 Provider（Custom Providers API v1 可用）。依赖扩展识别，若浏览器控制台出现注册失败，请看下方诊断信息。`,
                'ok',
            );
        } else if (state.mode === 'compat') {
            const reason = state.nativeError
                ? `原生 Provider 注册失败（${state.nativeError}），已自动降级。`
                : '当前酒馆没有 Custom Providers API（1.20.0 新增）。';
            setBanner(`${reason}已切换为兼容模式：读写酒馆内置的 Custom (OpenAI-compatible) 连接，功能不受影响。`, 'warn');
        } else {
            setBanner('扩展尚未激活。', 'info');
        }

        // 地址错误
        if (state.addressError) {
            nodes.addressError.hidden = false;
            nodes.addressError.textContent = state.addressError;
        } else {
            nodes.addressError.hidden = true;
            nodes.addressError.textContent = '';
        }

        // 头部状态与按钮忙碌态
        const probe = state.lastProbe;
        if (state.busy.probe) {
            nodes.headerDot.className = dotClassFor('busy');
            nodes.headerStatus.textContent = '检测中…';
        } else if (probe?.ok) {
            nodes.headerDot.className = dotClassFor('ok');
            nodes.headerStatus.textContent = `在线 · ${probe.models.length} 个模型${probe.elapsed ? ` · ${formatMs(probe.elapsed)}` : ''}`;
        } else if (probe?.needsKey) {
            nodes.headerDot.className = dotClassFor('warn');
            nodes.headerStatus.textContent = '在线 · 需要密钥';
        } else if (probe) {
            nodes.headerDot.className = dotClassFor('error');
            nodes.headerStatus.textContent = probe.status ? `HTTP ${probe.status}` : '连接失败';
        } else {
            nodes.headerDot.className = dotClassFor('idle');
            nodes.headerStatus.textContent = '待检测';
        }

        const setBusyButton = (button, busy) => {
            if (!button) return;
            button.disabled = Boolean(busy);
            button.classList.toggle('hxq-working', Boolean(busy));
        };
        setBusyButton(nodes.probeBtn, state.busy.probe);
        setBusyButton(nodes.saveUrlBtn, state.busy.saving);
        setBusyButton(nodes.fetchModelsBtn, state.busy.models);
        setBusyButton(nodes.testBtn, state.busy.test);
        setBusyButton(nodes.selectNativeBtn, state.busy.select);
        setBusyButton(nodes.applyCompatBtn, state.busy.compat);

        // 地址输入框：仅在未被聚焦且没有校验错误时跟随已保存地址（避免覆盖用户输入）
        if (nodes.urlInput && document.activeElement !== nodes.urlInput && !state.addressError
            && nodes.urlInput.value !== settings.baseUrl) {
            nodes.urlInput.value = settings.baseUrl;
        }

        // 密钥状态
        const keyStatus = state.keyStatus;
        if (keyStatus) {
            setStatusLine(nodes.keyStatusDot, nodes.keyStatusText, keyStatus.tone || 'idle', keyStatus.text);
        }

        updateConnectSection(state);

        // 思考等级
        if (nodes.thinkingSelect && nodes.thinkingSelect.value !== settings.thinking) {
            nodes.thinkingSelect.value = settings.thinking;
        }
        const level = THINKING_LEVELS.find((item) => item.value === settings.thinking) || THINKING_LEVELS[0];
        if (nodes.thinkingHint) nodes.thinkingHint.textContent = `当前：${level.label} —— ${level.hint}。`;

        // 模型目录（模型或搜索变化时重建）
        if (renderedModelsVersion !== state.modelsVersion) renderModels();
        else if (nodes.testModel) {
            const target = controller.resolveTestModel();
            nodes.testModel.textContent = target ? `测试模型：${target}` : '测试模型：未选择';
        }

        // 测试结果
        if (renderedTestVersion !== state.testVersion) renderTestResult();

        // 诊断
        const diagText = controller.getDiagnosticsText();
        if (nodes.diagPre && diagText !== renderedDiag) {
            nodes.diagPre.textContent = diagText;
            renderedDiag = diagText;
        }
    }

    /* ------------------------------------------------------------ Provider 卡片插槽 */

    function renderSlot() {
        const state = controller.getState();
        const settings = controller.settings();
        if (state.mode !== 'native') return;

        const slot = document.getElementById('custom_provider_extension_settings');
        if (!slot) return;
        if (!state.nativeSelected) {
            if (slot.querySelector('.hxq-slot')) slot.replaceChildren();
            return;
        }
        if (slot.querySelector('.hxq-slot')) return; // 已渲染

        const urlInput = el('input', {
            class: 'text_pole hxq-grow',
            type: 'text',
            placeholder: DEFAULT_BASE_URL,
            spellcheck: 'false',
            autocomplete: 'off',
        });
        urlInput.value = settings.baseUrl;

        const error = el('div', { class: 'hxq-error', hidden: true });
        const thinkingSelect = el('select', {
            class: 'text_pole hxq-grow',
            onchange: (event) => controller.setThinking(event.target.value),
        }, THINKING_LEVELS.map((item) => el('option', { value: item.value }, item.label)));
        thinkingSelect.value = settings.thinking;

        const saveBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn hxq-btn-accent',
            onclick: () => {
                const result = controller.applyAddress(urlInput.value);
                if (!result.ok) {
                    error.hidden = false;
                    error.textContent = result.error;
                    return;
                }
                error.hidden = true;
                urlInput.value = result.url;
                saveBtn.textContent = '已保存';
                setTimeout(() => { saveBtn.textContent = '保存地址'; }, 1400);
            },
        }, '保存地址');

        const openBtn = el('button', {
            type: 'button',
            class: 'menu_button hxq-btn',
            onclick: () => controller.openDrawer(),
        }, el('i', { class: 'fa-solid fa-sliders' }), ' 管理面板');

        const panel = el('div', { class: 'hxq-slot' },
            el('div', { class: 'hxq-slot-head' },
                logo('hxq-logo-sm'),
                el('b', {}, '汇星桥'),
                el('span', { class: 'hxq-tag' }, '本地网关设置'),
            ),
            el('label', { class: 'hxq-field' }, el('span', {}, '网关地址'), urlInput),
            el('div', { class: 'hxq-row' }, saveBtn, openBtn),
            el('label', { class: 'hxq-field' }, el('span', {}, '思考等级'), thinkingSelect),
            error,
            el('div', { class: 'hxq-hint' },
                '在下方「API Key」里粘贴汇星桥概览页的本地密钥并点击 Connect；连接成功后可在模型下拉框选模型，或打开「管理面板」检测链路、浏览模型目录与测试对话。'),
        );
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
