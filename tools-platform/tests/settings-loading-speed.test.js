const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

test('platform-settings-controller deduplicates lazy script loads and prefetches on open', () => {
    const controllerJs = fs.readFileSync(path.join(root, 'frontend/js/shared/platform-settings-controller.js'), 'utf8');
    let assetVersionFetches = 0;
    let appendedScripts = 0;
    const head = {
        appendChild(script) {
            appendedScripts++;
            setTimeout(() => script.onload && script.onload(), 5);
        }
    };
    const context = {
        window: {},
        navState: { settingsTab: 'primary', settings: {} },
        document: {
            head,
            body: { classList: { add() {}, remove() {} }, appendChild() {} },
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener() {},
            createElement: () => ({ src: '', onload: null, onerror: null })
        },
        localStorage: { getItem: () => 'admin' },
        NAV_BUILTIN_LINKS: [],
        renderPageSettingsTabs: () => '',
        getAuthHeaderForNav: () => ({}),
        isNavSuperAdmin: () => true,
        navLocaleText: zh => zh,
        navEscape: s => String(s ?? ''),
        navT: k => k,
        fetch: async () => {
            assetVersionFetches++;
            return { ok: true, json: async () => ({ version: 'v1' }) };
        },
        setTimeout,
        clearTimeout,
        Promise
    };
    vm.runInNewContext(`${controllerJs}\nthis.__testLoad = loadNavLazyScript;`, context);
    return Promise.all([
        context.__testLoad('/js/shared/channel-settings.js', 'err'),
        context.__testLoad('/js/shared/channel-settings.js', 'err'),
        context.__testLoad('/js/shared/channel-settings.js', 'err')
    ]).then(() => {
        assert.equal(assetVersionFetches, 1);
        assert.equal(appendedScripts, 1);
    });
});

test('channel-settings paints immediately from config + status without waiting on slow intranet probe or qr-code.js', async () => {
    const channelJs = fs.readFileSync(path.join(root, 'frontend/js/shared/channel-settings.js'), 'utf8');
    const fetchedUrls = [];
    let releaseAvailable;
    const availableGate = new Promise(resolve => { releaseAvailable = resolve; });

    function makeNode(tag = 'div') {
        const node = {
            tagName: tag.toUpperCase(),
            dataset: {},
            style: {},
            children: [],
            innerHTML: '',
            textContent: '',
            closest: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener() {},
            contains: () => true,
            isConnected: true
        };
        return node;
    }

    const head = {
        appendChild(node) {
            if (typeof node.src === 'string' && node.src.includes('qr-code.js')) {
                // Keep qr-code pending unless needed on QR scan
                return;
            }
            if (node.tagName === 'SCRIPT') setTimeout(() => node.onload && node.onload(), 0);
        }
    };
    const content = makeNode('div');
    const context = {
        window: {
            ToolsChannels: {
                relativeTime: () => '刚刚',
                request: async (method, reqPath) => {
                    if (reqPath === '/config') return { channel: 'welink', enabled: true, access: { users: { mode: 'all', whitelist: [], blacklist: [] }, groups: { mode: 'all', whitelist: [], blacklist: [] } }, push: { defaultTargets: [], allowUserPush: false } };
                    if (reqPath === '/status') return { enabled: true, connected: false, sdk: { available: true, version: '1.0.0' }, runtime: { state: 'idle' } };
                    if (reqPath.startsWith('/targets')) return { items: [{ kind: 'user', id: 'u1', name: 'Tester', lastSeenAt: Date.now() }] };
                    return {};
                }
            },
            ToolsI18n: { getLanguage: () => 'zh-CN' },
            ToolsQrCode: undefined,
            ToolsWelinkCli: undefined,
            ToolsWelinkSlashCommands: undefined,
            __isCurrentNavSettingsRender: (tab, el) => tab === 'channels' && el === content
        },
        document: {
            head,
            body: { contains: () => true, appendChild() {} },
            getElementById: () => null,
            activeElement: null,
            createElement: tag => makeNode(tag)
        },
        localStorage: { getItem: () => 'welink', setItem() {} },
        sessionStorage: { getItem: () => '' },
        fetch: async url => {
            fetchedUrls.push(url);
            if (url === '/api/channels/available') {
                await availableGate;
                return { ok: true, json: async () => ({ network: { weixinDisabled: true }, summary: { weixin: { disabledByIntranet: true } } }) };
            }
            if (url === '/api/ai/models') {
                return { ok: true, json: async () => ({ items: [{ id: 'gpt-x', name: 'GPT-X' }] }) };
            }
            return { ok: true, json: async () => ({ version: '1' }) };
        },
        URLSearchParams,
        setTimeout,
        clearTimeout,
        setInterval: () => 1,
        clearInterval() {},
        Promise
    };
    context.window.addEventListener = () => {};
    vm.runInNewContext(channelJs, context);

    const race = await Promise.race([
        context.window.ToolsChannelSettings.render(content).then(() => 'rendered'),
        new Promise(resolve => setTimeout(() => resolve('timeout'), 300))
    ]);

        assert.equal(race, 'rendered', 'renderInto should complete without waiting on /api/channels/available or qr-code.js');
    assert.match(content.innerHTML, /class="nch"/);
    assert.ok(fetchedUrls.includes('/api/channels/available'));
    releaseAvailable();
    await new Promise(resolve => setTimeout(resolve, 20));
    content.innerHTML = '';
    const reopenPromise = context.window.ToolsChannelSettings.render(content);
    assert.match(content.innerHTML, /class="nch"/, 'reopening channel tab should synchronously paint cached content before network resolves');
    await reopenPromise;
});
