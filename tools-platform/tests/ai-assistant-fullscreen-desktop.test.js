const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = relPath => fs.readFileSync(path.join(root, relPath), 'utf8');

test('ai-assistant fullscreen follows global wide mode and provides synced wide toggle', () => {
    const assistantJs = read('frontend/js/shared/ai-assistant.js');
    assert.doesNotThrow(() => new vm.Script(assistantJs), 'ai-assistant.js must parse cleanly');

    // CSS: fullscreen supports standard and wide column variables & wider message/table caps
    assert.match(assistantJs, /\.ai-panel\.fullscreen\s*\{[^}]*--ai-fs-col:\s*1080px/);
    assert.match(assistantJs, /\.ai-panel\.fullscreen\.is-wide,\s*html\.v2-wide\s+\.ai-panel\.fullscreen\s*\{[^}]*--ai-fs-col:\s*min\(1600px/);
    assert.match(assistantJs, /\.ai-panel\.fullscreen\.is-wide\s+\.ai-msg,\s*html\.v2-wide\s+\.ai-panel\.fullscreen\s+\.ai-msg/);
    assert.match(assistantJs, /\.ai-panel\.fullscreen\s+\.ai-action-btn\.ai-expand\s*\{\s*display:\s*none;\s*\}/);
    assert.match(assistantJs, /\.ai-panel\.fullscreen\s+\.ai-action-btn\.ai-wide-toggle\s*\{\s*display:\s*flex;\s*\}/);

    // JS: reads tools_home_wide / HomeShell.isWide, listens to tools:widechange & storage, toggles globally
    assert.match(assistantJs, /const WIDE_STORAGE_KEY\s*=\s*'tools_home_wide'/);
    assert.match(assistantJs, /function readGlobalWideMode\(\)/);
    assert.match(assistantJs, /function applyWideMode\(on\)/);
    assert.match(assistantJs, /function toggleGlobalWideMode\(\)/);
    assert.match(assistantJs, /window\.addEventListener\('tools:widechange'/);
    assert.match(assistantJs, /window\.addEventListener\('storage'/);
    assert.match(assistantJs, /document\.body\.dataset\.aiFullscreenTheme\s*=\s*assistantTheme/);
});

test('home-shell broadcasts global wide mode changes and syncs across storage/events', () => {
    const homeShellJs = read('frontend/js/home/home-shell.js');
    assert.doesNotThrow(() => new vm.Script(homeShellJs), 'home-shell.js must parse cleanly');

    assert.match(homeShellJs, /window\.dispatchEvent\(new CustomEvent\('tools:widechange',\s*\{\s*detail:\s*\{\s*wide:\s*next\s*\}\s*\}\)\)/);
    assert.match(homeShellJs, /#v2ToolFrame iframe\.v2-tool-frame-view/);
    assert.match(homeShellJs, /event\.key === 'tools_home_wide'/);
    assert.match(homeShellJs, /window\.addEventListener\('tools:widechange'/);
    assert.match(homeShellJs, /window\.HomeShell\s*=\s*\{[^}]*setWide,\s*isWide:/);
});

test('desktop-window reserves caption clearance and contrast for fullscreen ai-assistant header', () => {
    const desktopWinJs = read('frontend/js/shared/desktop-window.js');
    assert.doesNotThrow(() => new vm.Script(desktopWinJs), 'desktop-window.js must parse cleanly');

    // Fullscreen assistant header is draggable and clears Windows/macOS caption controls
    assert.match(desktopWinJs, /html\.is-desktop-app\s+\.ai-panel\.fullscreen\s+\.ai-header\s*\{\s*-webkit-app-region:\s*drag;/);
    assert.match(desktopWinJs, /html\.desktop-win:not\(\.desktop-fullscreen\)\s+\.ai-panel\.fullscreen\s+\.ai-header\s*\{[^}]*padding:\s*8px\s+calc\(var\(--desktop-win-controls,\s*190px\)\s*\+\s*22px\)/);
    assert.match(desktopWinJs, /html\.desktop-mac:not\(\.desktop-fullscreen\)\s+\.ai-panel\.fullscreen\s+\.ai-header\s*\{[^}]*padding-left:\s*calc\(var\(--desktop-controls-w,\s*76px\)\s*\+\s*16px\)/);

    // High z-index host chrome hidden and drag strips disabled during fullscreen assistant
    assert.match(desktopWinJs, /html\.is-desktop-app\s+body\.ai-chat-fullscreen\s+:is\(\.v2-side-float,\s*\.v2-tool-frame-actions\)\s*\{\s*display:\s*none\s*!important;\s*\}/);
    assert.match(desktopWinJs, /:not\(\.ai-chat-fullscreen\)\s+\.desktop-drag-welcome::after/);
    assert.match(desktopWinJs, /body\.v2-hub-open:not\(\.ai-chat-fullscreen\)\s+\.desktop-drag-hub/);

    // Light outer page + dark graph fullscreen assistant keeps Windows caption buttons legible
    assert.match(desktopWinJs, /html\.desktop-win:not\(\[data-theme="dark"\]\)\s+body\.ai-chat-fullscreen\[data-ai-fullscreen-theme="graph"\]\s+\.desktop-controls\s+button\s*\{\s*color:\s*#d1d5db;/);
});
