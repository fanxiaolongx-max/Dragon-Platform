'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const frontendDir = path.join(__dirname, '..', 'frontend');

function assertBalancedBraces(css, label) {
    let depth = 0;
    for (const ch of css) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        assert.ok(depth >= 0, `${label}: unexpected closing brace`);
    }
    assert.equal(depth, 0, `${label}: unbalanced CSS braces`);
}

test('narrow chat prompt cards define @container dc-chat responsive rules with valid CSS syntax', () => {
    const skillsCss = fs.readFileSync(path.join(frontendDir, 'css', 'dragon-claw-skills.css'), 'utf8');
    const dcCss = fs.readFileSync(path.join(frontendDir, 'css', 'dragon-claw.css'), 'utf8');
    const wspCss = fs.readFileSync(path.join(frontendDir, 'css', 'workspace-panel.css'), 'utf8');
    const themeCss = fs.readFileSync(path.join(frontendDir, 'css', 'home-theme.css'), 'utf8');
    const opsCss = fs.readFileSync(path.join(frontendDir, 'css', 'ops-inbox.css'), 'utf8');
    const sharedJs = fs.readFileSync(path.join(frontendDir, 'js', 'home', 'shared-conversations.js'), 'utf8');

    assertBalancedBraces(skillsCss, 'dragon-claw-skills.css');
    assertBalancedBraces(dcCss, 'dragon-claw.css');
    assertBalancedBraces(wspCss, 'workspace-panel.css');
    assertBalancedBraces(themeCss, 'home-theme.css');
    assertBalancedBraces(opsCss, 'ops-inbox.css');

    assert.match(skillsCss, /@container dc-chat \(max-width: 820px\)[\s\S]*?\.dc-skill-draft\s*\{[\s\S]*?grid-template-columns:\s*36px minmax\(0,\s*1fr\)/);
    assert.match(skillsCss, /@container dc-chat \(max-width: 820px\)[\s\S]*?\.dc-skill-draft-actions\s*\{[\s\S]*?grid-column:\s*1 \/ -1/);
    assert.match(dcCss, /@container dc-chat \(max-width: 720px\)[\s\S]*?\.dc-spot-card/);
    assert.match(dcCss, /@container dc-chat \(max-width: 660px\)[\s\S]*?\.dc-resume/);
    assert.match(wspCss, /@container dc-chat \(max-width: 640px\)[\s\S]*?\.dc-continue/);
    assert.match(wspCss, /@container dc-chat \(max-width: 640px\)[\s\S]*?\.dc-tool-row/);
    assert.match(wspCss, /@container dc-chat \(max-width: 580px\)[\s\S]*?\.dc-sub-head/);
    assert.match(sharedJs, /@container dc-chat \(max-width:640px\)\{[\s\S]*?\.shc-card\{flex-wrap:wrap/);
});

test('in a 1440px desktop viewport with a 460px split chat pane, SKILL and prompt cards stack cleanly without vertical text squishing', async (t) => {
    const browser = require('../backend/models/agent-browser');
    if (!browser.findChrome()) {
        t.skip('No local Chrome binary');
        return;
    }

    const server = http.createServer((req, res) => {
        if (req.url === '/fixture') {
            res.setHeader('content-type', 'text/html; charset=utf-8');
            res.end(`<!doctype html>
<html class="platform-home" data-theme="light">
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="/css/shared.css">
<link rel="stylesheet" href="/css/dragon-claw.css">
<link rel="stylesheet" href="/css/dragon-claw-skills.css">
<link rel="stylesheet" href="/css/workspace-panel.css">
<link rel="stylesheet" href="/css/home-shell.css">
<link rel="stylesheet" href="/css/home-theme.css">
<link rel="stylesheet" href="/css/conversation-rail.css">
<style>
body { margin: 0; }
.split-pane { width: 460px; }
body.dc-chatting .dc { height: auto !important; min-height: 0 !important; }
</style>
</head>
<body class="dc-chatting light-theme">
<div class="split-pane">
  <section class="dc">
    <div class="dc-thread">
      <div class="dc-msg dc-msg--ai">
        <div class="dc-msg-avatar"></div>
        <div class="dc-msg-main">
          <div class="dc-skill-draft is-saved" id="skillCard">
            <span class="dc-skill-draft-icon">📅</span>
            <div class="dc-skill-draft-body" id="skillBody">
              <b>昇腾模型社区每日签到 · @ascend-models-checkin</b>
              <span>打开昇腾模型服务平台的个人资料页完成每日签到，常规点击无效时自动改用脚本点击，并核验签到结果与积分变化。</span>
              <small class="dc-skill-draft-status">已保存为 @ascend-models-checkin</small>
            </div>
            <div class="dc-skill-draft-actions" id="skillActions">
              <button type="button" class="dc-action dc-action--primary">立即使用 @ascend-models-checkin</button>
              <button type="button" class="dc-action">下载 SKILL.md</button>
            </div>
          </div>
          <div class="dc-continue" id="continueCard">
            <span class="dc-continue-icon">⚡</span>
            <div class="dc-continue-text" id="continueText">
              <b>上一轮执行中断</b>
              <span>点击继续完成剩余任务。</span>
            </div>
            <button type="button" class="dc-action dc-action--primary" id="continueBtn">继续执行</button>
          </div>
        </div>
      </div>
    </div>
  </section>
</div>
</body>
</html>`);
            return;
        }
        const filePath = path.join(frontendDir, req.url.split('?')[0]);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            res.setHeader('content-type', filePath.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/octet-stream');
            fs.createReadStream(filePath).pipe(res);
            return;
        }
        res.statusCode = 404;
        res.end();
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const owner = 'default::narrow-cards-test';
    try {
        await browser.execute({ owner }, 'browser_navigate', { url: `${base}/fixture` });
        const st = browser._internal.owners.get(owner);
        const tab = st.tabs.get(st.active);
        await tab.cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        const metrics = await tab.evaluate(`(() => {
            const r = id => {
                const el = document.getElementById(id);
                const rect = el.getBoundingClientRect();
                return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
            };
            return {
                viewportWidth: window.innerWidth,
                skillCard: r('skillCard'),
                skillBody: r('skillBody'),
                skillActions: r('skillActions'),
                continueCard: r('continueCard'),
                continueText: r('continueText'),
                continueBtn: r('continueBtn')
            };
        })()`);

        assert.equal(metrics.viewportWidth, 1440);
        // Body must keep readable multi-character width (not squished to 1-char vertical column!)
        assert.ok(metrics.skillBody.width >= 200, `expected readable skillBody width >= 200, got ${metrics.skillBody.width}`);
        // Actions row must sit BELOW body row in narrow split-pane chat
        assert.ok(metrics.skillActions.top >= metrics.skillBody.bottom - 1, `expected actions below body: actions.top=${metrics.skillActions.top}, body.bottom=${metrics.skillBody.bottom}`);
        // No horizontal overflow
        assert.ok(metrics.skillCard.scrollWidth <= metrics.skillCard.clientWidth + 2, `skillCard overflowed horizontally: ${metrics.skillCard.scrollWidth} > ${metrics.skillCard.clientWidth}`);
        // Continue card also stacks action button cleanly below text
        assert.ok(metrics.continueText.width >= 200, `expected readable continueText width >= 200, got ${metrics.continueText.width}`);
        assert.ok(metrics.continueBtn.top >= metrics.continueText.bottom - 1, `expected continue button below text`);
    } finally {
        await browser.shutdownAll();
        await new Promise(resolve => server.close(resolve));
    }
});
