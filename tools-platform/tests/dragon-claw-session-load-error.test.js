const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = relPath => fs.readFileSync(path.join(root, relPath), 'utf8');

test('session load failure diagnostics cover sync, messages, retry banner, and raw details panel', () => {
    const dc = read('frontend/js/home/dragon-claw.js');
    const shared = read('frontend/js/home/shared-conversations.js');
    const css = read('frontend/css/dragon-claw.css');

    // Bilingual I18N keys for retry failure details
    const zh = dc.slice(dc.indexOf("'zh-CN': {"), dc.indexOf("'en-US': {"));
    const en = dc.slice(dc.indexOf("'en-US': {"), dc.indexOf('const AVATAR'));
    for (const key of [
        'sessionLoadFailed',
        'sessionRetryReason',
        'sessionErrorReasonLabel',
        'sessionErrorToggle',
        'sessionEmptyReason',
        'sessionSyncFailedPrefix',
        'sessionNetworkError',
        'sessionInvalidJson'
    ]) {
        assert.match(zh, new RegExp(`\\b${key}:`), `${key} present in zh-CN`);
        assert.match(en, new RegExp(`\\b${key}:`), `${key} present in en-US`);
    }

    // Shared conversation sync preserves diagnostics and propagates non-revoked sync failures
    assert.match(shared, /const rawText = await res\.text\(\)\.catch\(\(\) => ''\);/);
    assert.match(shared, /x-request-id/);
    assert.match(shared, /syncError:/);

    // Dragon Claw captures HTTP/network diagnostics, preserves Empty session + sync diagnostics, and escapes output
    assert.match(dc, /async function runDiagnosticFetch\(/);
    assert.match(dc, /function summarizeSessionError\(/);
    assert.match(dc, /function formatSessionDiagnostics\(/);
    assert.match(dc, /function renderSessionLoadFailure\(/);
    assert.match(dc, /SHARED_SYNC_AND_EMPTY/);
    assert.match(dc, /escapeHtml\(rawReport\)/);

    // Styling for error card, retry reason banner, and collapsible preformatted raw logs
    for (const cls of [
        '.dc-session-err-card',
        '.dc-session-err-head',
        '.dc-session-err-reason',
        '.dc-session-err-details',
        '.dc-session-err-raw-bar',
        '.dc-session-err-copy',
        '.dc-session-err-pre'
    ]) {
        assert.ok(css.includes(cls), `CSS defines ${cls}`);
    }
});
