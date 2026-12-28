const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const assistant = fs.readFileSync(path.join(root, 'frontend/js/shared/ai-assistant.js'), 'utf8');
const routes = fs.readFileSync(path.join(root, 'backend/routes/ai.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'backend/server.js'), 'utf8');
const navbar = require('./helpers/platform-source.cjs').readPlatformSource();

test('assistant bubble and dialogs follow the current page theme first', () => {
    assert.match(assistant, /function detectPageAssistantTheme\(\)/);
    assert.match(assistant, /detectPageAssistantTheme\(\) \|\| getFallbackAssistantTheme\(\)/);
    assert.match(assistant, /new MutationObserver\(\(\) => applyContextTheme\(\)\)/);
    assert.match(assistant, /proactiveAlert\.dataset\.theme = assistantTheme/);
    assert.match(assistant, /archiveOverlay\.dataset\.theme = assistantTheme/);
});

test('reminder APIs need a login and let every user record their own reaction', () => {
    assert.match(routes, /router\.get\('\/proactive-digest', checkAuth/);
    assert.match(routes, /router\.post\('\/proactive-digest\/feedback', checkAuth/);
    assert.match(server, /req\.path === '\/ai\/proactive-digest\/feedback'\) return next\(\)/);
});

test('navbar loads the proactive assistant without a pinned stale version', () => {
    assert.match(navbar, /loadNavLazyScript\('\/js\/shared\/ai-assistant\.js'/);
    assert.doesNotMatch(navbar, /ai-assistant\.js\?v=/);
});
