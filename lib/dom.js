/**
 * 汇星桥 SillyTavern 扩展 · DOM 小工具
 *
 * 只负责创建节点，不做状态管理；不使用 innerHTML 拼接动态内容（SVG 常量除外）。
 */

export const LOGO_SVG = `
<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path d="M9 30c5.5-9.5 24.5-9.5 30 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M11 35h26" fill="none" stroke="#ffffff" stroke-opacity=".85" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M15 30.5V35M24 26.6V35M33 30.5V35" fill="none" stroke="#ffffff" stroke-opacity=".9" stroke-width="2" stroke-linecap="round"/>
    <path d="M24 11.5l1.9 3.8 4.2.6-3 3 .7 4.2L24 21.2l-3.8 1.9.7-4.2-3-3 4.2-.6z" fill="#FFE08A"/>
</svg>`;

/**
 * 创建 DOM 节点。
 * attrs 约定：
 * - class / id / type / placeholder / title / value / href ...
 * - text: textContent
 * - html: innerHTML（仅用于上面的静态 SVG 常量，不要传用户内容）
 * - onxxx: 事件监听
 * - true: 布尔属性；false / null / undefined 跳过
 */
export function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value; // 仅用于静态 SVG 常量
        else if (key === 'dataset' && typeof value === 'object') {
            for (const [dk, dv] of Object.entries(value)) {
                if (dv === undefined || dv === null) continue;
                if (!node.dataset) node.dataset = {};
                node.dataset[dk] = String(dv);
                node.setAttribute(`data-${dk.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, String(dv));
            }
        } else if (key.startsWith('on') && typeof value === 'function') {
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

/** 品牌 Logo 节点（渐变底由 CSS .hxq-logo 提供）。 */
export function logo(extraClass = '') {
    return el('span', { class: `hxq-logo ${extraClass}`.trim(), html: LOGO_SVG });
}

export function link(url, text) {
    return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'hxq-link' }, text);
}

export function dotClassFor(tone) {
    if (tone === 'ok') return 'hxq-dot hxq-dot-ok';
    if (tone === 'warn') return 'hxq-dot hxq-dot-warn';
    if (tone === 'error' || tone === 'err') return 'hxq-dot hxq-dot-err';
    if (tone === 'busy') return 'hxq-dot hxq-dot-busy';
    return 'hxq-dot hxq-dot-idle';
}

/** 秒数倒计时文本。 */
export function fmtRemaining(until, now = Date.now()) {
    const ms = Number(until) - now;
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const seconds = Math.ceil(ms / 1000);
    if (seconds < 60) return `${seconds} 秒`;
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
}

/** 紧凑数字（12345 → 1.2万）。 */
export function fmtCompactNumber(value) {
    const num = Number(value) || 0;
    if (num >= 100000000) return `${(num / 100000000).toFixed(1)} 亿`;
    if (num >= 10000) return `${(num / 10000).toFixed(1)} 万`;
    return String(num);
}

/** 简单的按钮构建器。 */
export function button(label, options = {}) {
    const {
        icon,
        id,
        className = '',
        title,
        disabled = false,
        busy = false,
        onClick,
        attrs = {},
    } = options;
    const classes = ['menu_button', 'hxq-btn', className].filter(Boolean).join(' ');
    const node = el('button', {
        type: 'button',
        class: classes,
        id,
        title,
        disabled: disabled || busy || undefined,
        'aria-busy': busy ? 'true' : undefined,
        ...attrs,
        onclick: onClick,
    });
    if (busy) node.classList.add('hxq-working');
    if (icon) node.append(el('i', { class: `fa-solid ${icon}` }));
    node.append(el('span', {}, label));
    return node;
}
