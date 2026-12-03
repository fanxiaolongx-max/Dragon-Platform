const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const graphSource = fs.readFileSync(path.join(root, 'frontend/js/shared/ai-knowledge-graph-spatial-themes-v5.js'), 'utf8');
const homeShellSource = fs.readFileSync(path.join(root, 'frontend/js/home/home-shell.js'), 'utf8');

function makeElement(tag = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    let _innerHTML = '';
    const el = {
        tagName: String(tag).toUpperCase(),
        nodeName: String(tag).toUpperCase(),
        style: {},
        children: [],
        childNodes: [{ nodeValue: '' }],
        classList: {
            add: (...names) => names.forEach(n => classes.add(n)),
            remove: (...names) => names.forEach(n => classes.delete(n)),
            toggle: (n, force) => {
                const next = force === undefined ? !classes.has(n) : Boolean(force);
                if (next) classes.add(n);
                else classes.delete(n);
                return next;
            },
            contains: n => classes.has(n)
        },
        dataset: new Proxy({}, {
            get: (_, prop) => attrs.get(`data-${String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase())}`),
            set: (_, prop, val) => {
                attrs.set(`data-${String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase())}`, String(val));
                return true;
            }
        }),
        getAttribute: k => attrs.has(k) ? attrs.get(k) : null,
        setAttribute: (k, v) => { attrs.set(k, String(v)); },
        appendChild: child => { el.children.push(child); return child; },
        addEventListener: (type, fn) => {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatchEvent: evt => {
            (listeners.get(evt.type) || []).forEach(fn => fn(evt));
        },
        replaceChildren: () => {},
        focus: () => {},
        get innerHTML() { return _innerHTML; },
        set innerHTML(v) { _innerHTML = String(v); },
        getContext: () => ({
            setTransform: () => {},
            clearRect: () => {},
            save: () => {},
            restore: () => {},
            beginPath: () => {},
            arc: () => {},
            fill: () => {},
            stroke: () => {},
            moveTo: () => {},
            lineTo: () => {}
        }),
        getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 })
    };
    return el;
}

function createGraphFixture({ rootTheme = 'light', storedPrefs = null, toolsTheme = null, fixedToolTheme = false } = {}) {
    const storageMap = new Map();
    if (storedPrefs !== null) storageMap.set('ai_kg_preferences', JSON.stringify(storedPrefs));
    if (toolsTheme !== null) storageMap.set('tools_theme', toolsTheme);

    const htmlAttrs = new Map();
    if (rootTheme) htmlAttrs.set('data-theme', rootTheme);

    const observers = [];
    const windowListeners = new Map();
    const docListeners = new Map();

    const makeQueryable = (tag = 'div') => {
        const el = makeElement(tag);
        el.querySelector = () => null;
        el.querySelectorAll = () => [];
        return el;
    };

    const paletteSelect = makeQueryable('select');
    paletteSelect.dataset.setting = 'palette';
    paletteSelect.value = 'light';

    const legendEl = makeQueryable('div');
    const themeToggleButton = makeQueryable('button');
    const titleEl = makeQueryable('div');
    const subtitleEl = makeQueryable('div');
    const densitySwitch = makeQueryable('div');
    const monthWrap = makeQueryable('label');
    const monthSelect = makeQueryable('select');
    const chatLimitWrap = makeQueryable('label');
    const chatLimitInput = makeQueryable('input');
    const chatLimitOutput = makeQueryable('output');
    const refreshButton = makeQueryable('button');
    const motionButton = makeQueryable('button');
    const tourButton = makeQueryable('button');
    const soundButton = makeQueryable('button');
    const controlsButton = makeQueryable('button');
    const fullscreenButton = makeQueryable('button');
    const controlPanel = makeQueryable('div');
    const growButton = makeQueryable('button');
    const chatDialog = makeQueryable('div');
    const chatDialogTitle = makeQueryable('div');
    const chatDialogMeta = makeQueryable('div');
    const chatDialogList = makeQueryable('div');
    const chatSearchForm = makeQueryable('form');
    const chatSearchInput = makeQueryable('input');
    const chatSearchButton = makeQueryable('button');
    const chatLoadMoreButton = makeQueryable('button');
    const chatMessages = makeQueryable('div');
    const canvas = makeQueryable('canvas');
    const main = makeQueryable('div');
    const stage = makeQueryable('div');
    const sidebar = makeQueryable('aside');
    const sidebarToggle = makeQueryable('button');
    const loading = makeQueryable('div');
    loading.querySelector = () => makeQueryable('div');
    const statuses = makeQueryable('div');
    const searchInput = makeQueryable('input');
    const searchCount = makeQueryable('span');
    const viewSwitch = makeQueryable('div');
    const dimSwitch = makeQueryable('div');
    const hintEl = makeQueryable('div');
    const fitBtn = makeQueryable('button');
    const closeBtn = makeQueryable('button');
    const ctrlCloseBtn = makeQueryable('button');
    const resetBtn = makeQueryable('button');
    const chatCloseBtn = makeQueryable('button');
    const optionMap = Object.fromEntries(['light', 'galaxy', 'cosmic', 'obsidian', 'aurora'].map(k => [k, makeQueryable('option')]));
    const modeMap = Object.fromEntries(['knowledge', 'metrics', 'chat'].map(k => [k, makeQueryable('button')]));
    const controlLabelMap = Object.fromEntries([
        '[data-kg-control-title]', '[data-kg-appearance-title]', '[data-kg-force-title]',
        '[data-kg-palette-label]', '[data-kg-particle-density-label]', '[data-kg-node-size-label]',
        '[data-kg-line-width-label]', '[data-kg-label-density-label]', '[data-kg-label-opacity-label]',
        '[data-kg-growth-speed-label]', '[data-kg-center-label]', '[data-kg-repulsion-label]',
        '[data-kg-attraction-label]', '[data-kg-link-length-label]', '[data-kg-drift-label]'
    ].map(s => [s, makeQueryable('span')]));

    controlPanel.querySelector = sel => {
        if (sel === '.ai-kg-control-close') return ctrlCloseBtn;
        if (sel === '#aiKgResetControls') return resetBtn;
        const optMatch = sel.match(/^option\[value="([^"]+)"\]$/);
        if (optMatch) return optionMap[optMatch[1]] || makeQueryable('option');
        return controlLabelMap[sel] || makeQueryable('span');
    };
    controlPanel.querySelectorAll = sel => (sel === '[data-setting]' ? [paletteSelect] : []);

    let overlay;
    const byId = {
        '#aiKgCanvas': canvas, '#aiKgStage': stage, '#aiKgSidebar': sidebar, '#aiKgSidebarToggle': sidebarToggle,
        '#aiKgLoading': loading, '#aiKgStatuses': statuses, '#aiKgSearch': searchInput, '#aiKgSearchCount': searchCount,
        '#aiKgTitle': titleEl, '#aiKgSubtitle': subtitleEl, '#aiKgLegend': legendEl, '#aiKgMonthWrap': monthWrap,
        '#aiKgMonth': monthSelect, '#aiKgChatLimitWrap': chatLimitWrap, '#aiKgChatLimit': chatLimitInput,
        '#aiKgChatLimitOutput': chatLimitOutput, '#aiKgDensitySwitch': densitySwitch, '#aiKgRefresh': refreshButton,
        '#aiKgMotion': motionButton, '#aiKgTour': tourButton, '#aiKgSound': soundButton,
        '#aiKgThemeToggle': themeToggleButton, '#aiKgControls': controlsButton, '#aiKgFullscreen': fullscreenButton,
        '#aiKgControlPanel': controlPanel, '#aiKgGrow': growButton, '#aiKgChatDialog': chatDialog,
        '#aiKgChatTitle': chatDialogTitle, '#aiKgChatMeta': chatDialogMeta, '#aiKgChatList': chatDialogList,
        '#aiKgChatSearch': chatSearchForm, '#aiKgChatSearchInput': chatSearchInput,
        '#aiKgChatSearchButton': chatSearchButton, '#aiKgChatLoadMore': chatLoadMoreButton,
        '#aiKgChatMessages': chatMessages, '#aiKgViewSwitch': viewSwitch, '#aiKgDimensionSwitch': dimSwitch,
        '#aiKgHint': hintEl, '#aiKgFit': fitBtn, '#aiKgClose': closeBtn, '#aiKgChatClose': chatCloseBtn
    };

    const documentElement = {
        lang: 'zh-CN',
        classList: { contains: () => false },
        getAttribute: k => htmlAttrs.has(k) ? htmlAttrs.get(k) : null,
        setAttribute: (k, v) => {
            htmlAttrs.set(k, String(v));
            observers.forEach(o => {
                if (o.targets.includes(documentElement)) o.cb([{ type: 'attributes', attributeName: k, target: documentElement }]);
            });
        }
    };
    const body = makeQueryable('body');
    const head = makeQueryable('head');

    const windowObj = {
        devicePixelRatio: 1,
        __toolsPlatformTheme: fixedToolTheme ? { fixed: true, theme: rootTheme } : undefined,
        addEventListener: (type, fn) => {
            if (!windowListeners.has(type)) windowListeners.set(type, []);
            windowListeners.get(type).push(fn);
        },
        setTimeout: (fn) => 1,
        clearTimeout: () => {},
        requestAnimationFrame: () => 0,
        cancelAnimationFrame: () => {}
    };
    windowObj.window = windowObj;

    const context = {
        window: windowObj,
        document: {
            documentElement,
            body,
            head,
            createTextNode: text => ({ nodeValue: String(text) }),
            createElement: tag => {
                const el = makeQueryable(tag);
                if (tag === 'div' && !overlay) {
                    overlay = el;
                    overlay.querySelector = sel => {
                        if (byId[sel]) return byId[sel];
                        if (sel === '.ai-kg-main') return main;
                        const modeMatch = sel.match(/^\[data-kg-mode="([^"]+)"\]$/);
                        if (modeMatch) return modeMap[modeMatch[1]] || makeQueryable('button');
                        return makeQueryable('div');
                    };
                    overlay.querySelectorAll = () => [];
                }
                return el;
            },
            getElementById: () => null,
            addEventListener: (type, fn) => {
                if (!docListeners.has(type)) docListeners.set(type, []);
                docListeners.get(type).push(fn);
            }
        },
        localStorage: {
            getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
            setItem: (k, v) => storageMap.set(k, String(v))
        },
        sessionStorage: { getItem: () => null },
        MutationObserver: class {
            constructor(cb) { this.cb = cb; this.targets = []; }
            observe(target) { this.targets.push(target); observers.push(this); }
        },
        ResizeObserver: class { observe() {} },
        Audio: class { constructor() { this.volume = 0; } pause() {} },
        AbortController: class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } },
        fetch: async () => ({
            ok: true,
            text: async () => '',
            body: { getReader: () => ({ read: async () => ({ done: true, value: new Uint8Array() }) }) }
        }),
        requestAnimationFrame: () => 0,
        cancelAnimationFrame: () => {},
        setTimeout: () => 1,
        clearTimeout: () => {},
        performance: { now: () => 0 },
        TextDecoder
    };

    vm.runInNewContext(graphSource, context);

    return {
        window: windowObj,
        overlay,
        legendEl,
        themeToggleButton,
        paletteSelect,
        controlPanel,
        resetBtn,
        storageMap,
        setProjectTheme(theme) {
            documentElement.setAttribute('data-theme', theme);
        },
        dispatchStorage(key, newValue) {
            if (key) {
                if (newValue === null) storageMap.delete(key);
                else storageMap.set(key, newValue);
            } else {
                storageMap.clear();
            }
            (windowListeners.get('storage') || []).forEach(fn => fn({ key, newValue }));
        },
        selectPalette(value) {
            paletteSelect.value = value;
            controlPanel.dispatchEvent({
                type: 'input',
                target: { closest: sel => (sel === '[data-setting]' ? paletteSelect : null) }
            });
        }
    };
}

test('knowledge graph initializes dark/light from project theme even with stale ai_kg_preferences', () => {
    const darkFromAttr = createGraphFixture({
        rootTheme: 'dark',
        storedPrefs: { palette: 'light' }
    });
    assert.equal(darkFromAttr.overlay.dataset.palette, 'galaxy');
    assert.equal(darkFromAttr.themeToggleButton.textContent, '🌙');
    assert.match(darkFromAttr.legendEl.innerHTML, /#f5f7ff/);

    const lightFromAttr = createGraphFixture({
        rootTheme: 'light',
        storedPrefs: { palette: 'galaxy' }
    });
    assert.equal(lightFromAttr.overlay.dataset.palette, 'light');
    assert.equal(lightFromAttr.themeToggleButton.textContent, '☀️');
    assert.match(lightFromAttr.legendEl.innerHTML, /#1e293b/);

    const darkFromStorageFallback = createGraphFixture({
        rootTheme: null,
        toolsTheme: 'dark',
        storedPrefs: { palette: 'light' }
    });
    assert.equal(darkFromStorageFallback.overlay.dataset.palette, 'galaxy');
});

test('knowledge graph automatically switches light/dark when project theme toggles and remembers dark palette', () => {
    const f = createGraphFixture({ rootTheme: 'light' });
    assert.equal(f.overlay.dataset.palette, 'light');

    // Toggle project to dark while graph is loaded
    f.setProjectTheme('dark');
    assert.equal(f.overlay.dataset.palette, 'galaxy');
    assert.equal(f.themeToggleButton.textContent, '🌙');

    // User chooses aurora while in dark mode
    f.selectPalette('aurora');
    assert.equal(f.overlay.dataset.palette, 'aurora');

    // Project switches back to light -> graph switches to light
    f.setProjectTheme('light');
    assert.equal(f.overlay.dataset.palette, 'light');
    assert.equal(f.themeToggleButton.textContent, '☀️');

    // Project switches back to dark -> graph restores user's preferred dark palette (aurora)
    f.setProjectTheme('dark');
    assert.equal(f.overlay.dataset.palette, 'aurora');
    assert.equal(f.themeToggleButton.textContent, '🌙');

    // Reset controls restores default dark palette when project is dark
    f.resetBtn.onclick();
    assert.equal(f.overlay.dataset.palette, 'galaxy');
});

test('knowledge graph syncs with project theme on open() even after local toggle override', () => {
    const f = createGraphFixture({ rootTheme: 'light' });
    f.themeToggleButton.onclick();
    assert.equal(f.overlay.dataset.palette, 'galaxy');

    // Reopening graph aligns it back to the project's light theme
    f.window.AIKnowledgeGraph.open({ mode: 'knowledge' });
    assert.equal(f.overlay.dataset.palette, 'light');
    f.window.AIKnowledgeGraph.close();

    // Switching project to dark while closed, then opening -> dark
    f.setProjectTheme('dark');
    f.window.AIKnowledgeGraph.open({ mode: 'knowledge' });
    assert.equal(f.overlay.dataset.palette, 'galaxy');
});

test('knowledge graph follows tools_theme storage events except on fixed-theme tool pages', () => {
    const normal = createGraphFixture({ rootTheme: 'light', toolsTheme: 'light' });
    normal.dispatchStorage('tools_theme', 'dark');
    assert.equal(normal.overlay.dataset.palette, 'galaxy');
    normal.dispatchStorage('tools_theme', 'light');
    assert.equal(normal.overlay.dataset.palette, 'light');

    const fixedTool = createGraphFixture({ rootTheme: 'light', toolsTheme: 'dark', fixedToolTheme: true });
    assert.equal(fixedTool.overlay.dataset.palette, 'light');
    fixedTool.dispatchStorage('tools_theme', 'dark');
    assert.equal(fixedTool.overlay.dataset.palette, 'light');
});

test('home-shell syncs data-theme when tools_theme changes via storage event', () => {
    assert.match(homeShellSource, /event\.key === 'tools_theme'/);
    assert.match(homeShellSource, /root\.setAttribute\('data-theme', nextTheme\)/);
});
