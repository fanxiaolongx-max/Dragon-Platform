'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'frontend/index.html'), 'utf8');
const loginHtml = fs.readFileSync(path.join(ROOT, 'frontend/pages/login.html'), 'utf8');
const cinemaHtml = fs.readFileSync(path.join(ROOT, 'frontend/pages/cinema.html'), 'utf8');
const homeShellJs = fs.readFileSync(path.join(ROOT, 'frontend/js/home/home-shell.js'), 'utf8');
const homeShellCss = fs.readFileSync(path.join(ROOT, 'frontend/css/home-shell.css'), 'utf8');
const electronMainJs = fs.readFileSync(path.join(ROOT, 'electron-main.js'), 'utf8');
const knowledgeGraphJs = fs.readFileSync(path.join(ROOT, 'frontend/js/shared/ai-knowledge-graph-spatial-themes-v5.js'), 'utf8');

function extractScriptContaining(html, needle) {
    const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    const found = matches.find(m => m[1].includes(needle));
    assert.ok(found, `Expected inline <script> containing ${needle}`);
    return found[1];
}

function runInlineThemeScript(scriptSource, { storedTheme = null, osDark = false } = {}) {
    const attrs = new Map();
    const dataset = {};
    const root = {
        dataset,
        style: {},
        setAttribute(k, v) {
            attrs.set(k, String(v));
            if (k === 'data-theme') dataset.theme = String(v);
            if (k === 'data-theme-mode') dataset.themeMode = String(v);
        },
        getAttribute(k) {
            return attrs.has(k) ? attrs.get(k) : null;
        }
    };
    const storage = new Map();
    if (storedTheme !== null) storage.set('tools_theme', storedTheme);
    const sandbox = {
        document: { documentElement: root },
        localStorage: {
            getItem: k => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => storage.set(k, String(v))
        },
        URLSearchParams,
        window: {
            location: { search: '' },
            matchMedia(query) {
                return { media: query, matches: /prefers-color-scheme:\s*dark/i.test(query) ? osDark : false };
            }
        }
    };
    sandbox.window.document = sandbox.document;
    sandbox.window.localStorage = sandbox.localStorage;
    vm.runInNewContext(scriptSource, sandbox);
    return {
        theme: root.getAttribute('data-theme') || root.dataset.theme || null,
        mode: root.getAttribute('data-theme-mode') || root.dataset.themeMode || null
    };
}

test('first-paint inline theme scripts resolve light, dark, and system across index, login, and cinema', () => {
    const scripts = [
        ['index.html', extractScriptContaining(indexHtml, "localStorage.getItem('tools_theme')")],
        ['login.html', extractScriptContaining(loginHtml, "localStorage.getItem('tools_theme')")],
        ['cinema.html', extractScriptContaining(cinemaHtml, "localStorage.getItem('tools_theme')")]
    ];

    for (const [name, script] of scripts) {
        assert.deepEqual(runInlineThemeScript(script, { storedTheme: null, osDark: true }), { theme: 'light', mode: 'light' }, `${name} defaults to light when unset`);
        assert.deepEqual(runInlineThemeScript(script, { storedTheme: 'light', osDark: true }), { theme: 'light', mode: 'light' }, `${name} honors explicit light`);
        assert.deepEqual(runInlineThemeScript(script, { storedTheme: 'dark', osDark: false }), { theme: 'dark', mode: 'dark' }, `${name} honors explicit dark`);
        assert.deepEqual(runInlineThemeScript(script, { storedTheme: 'system', osDark: false }), { theme: 'light', mode: 'system' }, `${name} system + OS light -> light`);
        assert.deepEqual(runInlineThemeScript(script, { storedTheme: 'system', osDark: true }), { theme: 'dark', mode: 'system' }, `${name} system + OS dark -> dark`);
    }
});

test('electron-main allows OS color scheme propagation via nativeTheme.themeSource = system', () => {
    assert.match(electronMainJs, /nativeTheme\.themeSource\s*=\s*'system'/);
    assert.doesNotMatch(electronMainJs, /nativeTheme\.themeSource\s*=\s*'light'/);
});

test('home-shell implements light/dark/system picker, live prefers-color-scheme listener, and storage sync', () => {
    assert.match(homeShellJs, /monitor:\s*'<rect/);
    assert.match(homeShellJs, /system:\s*'跟随系统'/);
    assert.match(homeShellJs, /system:\s*'System'/);
    assert.match(homeShellJs, /matchMedia\('\(prefers-color-scheme: dark\)'\)/);
    assert.match(homeShellJs, /data-v2-theme="light"/);
    assert.match(homeShellJs, /data-v2-theme="dark"/);
    assert.match(homeShellJs, /data-v2-theme="system"/);
    assert.match(homeShellJs, /getThemePreference/);
    assert.match(homeShellCss, /\.v2-theme-picker\s*\{/);
    assert.match(homeShellCss, /\.v2-theme-opt\.is-active\s*\{/);
    assert.match(homeShellCss, /\.v2-theme-toggle\.is-expanded\s+\.v2-pop-arrow/);
});

test('home-shell theme state machine switches live on OS change only when preference is system', () => {
    const startIdx = homeShellJs.indexOf('// ── 主题（支持浅色 / 深色 / 跟随系统自动切换） ──');
    const endIdx = homeShellJs.indexOf('function init()', startIdx);
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Expected theme section in home-shell.js');
    const themeBlock = homeShellJs.slice(startIdx, endIdx);

    const attrs = new Map();
    const root = {
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: k => (attrs.has(k) ? attrs.get(k) : null)
    };
    const storage = new Map();
    let mediaMatches = false;
    const mediaListeners = [];
    let renderUserMenuCalls = 0;

    const sandbox = {
        root,
        openPop: null,
        userPop: {},
        renderUserMenu: () => { renderUserMenuCalls++; },
        localStorage: {
            getItem: k => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: k => storage.delete(k)
        },
        window: {
            matchMedia(query) {
                assert.equal(query, '(prefers-color-scheme: dark)');
                return {
                    get matches() { return mediaMatches; },
                    addEventListener(type, fn) {
                        if (type === 'change') mediaListeners.push(fn);
                    }
                };
            }
        }
    };

    const api = vm.runInNewContext(
        `${themeBlock}\n;({ setTheme, getThemePreference, resolveTheme, readThemePreference, applyTheme });`,
        sandbox
    );

    assert.equal(api.getThemePreference(), 'light');
    assert.equal(mediaListeners.length, 1);

    // Explicit dark ignores OS change
    api.setTheme('dark');
    assert.equal(storage.get('tools_theme'), 'dark');
    assert.equal(root.getAttribute('data-theme'), 'dark');
    assert.equal(root.getAttribute('data-theme-mode'), 'dark');
    mediaMatches = false;
    mediaListeners[0]({ matches: false });
    assert.equal(root.getAttribute('data-theme'), 'dark');

    // System mode follows OS light -> dark -> light live
    api.setTheme('system');
    assert.equal(storage.get('tools_theme'), 'system');
    assert.equal(api.getThemePreference(), 'system');
    assert.equal(root.getAttribute('data-theme'), 'light');
    assert.equal(root.getAttribute('data-theme-mode'), 'system');

    sandbox.openPop = { pop: sandbox.userPop };
    mediaMatches = true;
    mediaListeners[0]({ matches: true });
    assert.equal(root.getAttribute('data-theme'), 'dark');
    assert.equal(root.getAttribute('data-theme-mode'), 'system');
    assert.equal(renderUserMenuCalls, 1);

    mediaMatches = false;
    mediaListeners[0]({ matches: false });
    assert.equal(root.getAttribute('data-theme'), 'light');
    assert.equal(renderUserMenuCalls, 2);

    // Explicit light stops reacting to OS changes
    api.setTheme('light');
    mediaMatches = true;
    mediaListeners[0]({ matches: true });
    assert.equal(root.getAttribute('data-theme'), 'light');
    assert.equal(api.getThemePreference(), 'light');
});

test('knowledge graph resolves system tools_theme according to OS prefers-color-scheme', () => {
    assert.match(knowledgeGraphJs, /function resolveStoredProjectTheme\(raw\)/);
    assert.match(knowledgeGraphJs, /if \(raw === 'system'\)/);
    assert.match(knowledgeGraphJs, /handleGraphSystemTheme/);
});
