const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const request = require('supertest');
const CFB = require('cfb');

const rootDir = path.join(__dirname, '..');

test('ai-report.html loads shared report-msg-export.js before ai-report/export.js', () => {
    const html = fs.readFileSync(path.join(rootDir, 'frontend/pages/ai-report.html'), 'utf8');
    const msgIdx = html.indexOf('/js/shared/report-msg-export.js');
    const exportIdx = html.indexOf('/js/ai-report/export.js');
    assert.ok(msgIdx > 0, 'ai-report.html must load report-msg-export.js');
    assert.ok(exportIdx > msgIdx, 'report-msg-export.js must load before ai-report/export.js');
});

test('report-msg-export emailColor blends rgba and color(srgb) onto white hex for Outlook', () => {
    const source = fs.readFileSync(path.join(rootDir, 'frontend/js/shared/report-msg-export.js'), 'utf8');
    const fakeWindow = {};
    vm.runInNewContext(source, { window: fakeWindow, document: {}, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 } });
    const { emailColor } = fakeWindow.ReportMsgExport;
    assert.equal(typeof emailColor, 'function');
    assert.equal(emailColor('rgb(31, 94, 149)'), '#1f5e95');
    assert.equal(emailColor('rgba(0, 0, 0, 0)'), '');
    assert.equal(emailColor('rgba(0, 0, 0, 0.5)'), '#808080');
    assert.equal(emailColor('color(srgb 0 0 1 / 0.5)'), '#8080ff');
    assert.equal(emailColor('color(srgb 1 0 0)'), '#ff0000');
    assert.equal(emailColor('#123456'), '#123456');
});

test('report-msg-export preserves inline <small> tags, skips 0px none borders, and supports data-frame double', () => {
    const source = fs.readFileSync(path.join(rootDir, 'frontend/js/shared/report-msg-export.js'), 'utf8');
    assert.match(source, /'SMALL'/);
    assert.match(source, /ZERO_BORDER_RE/);
    assert.match(source, /root\.dataset\?\.frame/);
    assert.match(source, /Authorization/);
});

test('ai-report/export.js routes MSG export through prepareEmailSheet and ReportMsgExport.download with PNG charts and table layouts', () => {
    const exportJs = fs.readFileSync(path.join(rootDir, 'frontend/js/ai-report/export.js'), 'utf8');
    const widgetsJs = fs.readFileSync(path.join(rootDir, 'frontend/js/ai-report/widgets.js'), 'utf8');

    // Widgets expose canvas PNG rendering for Outlook email compatibility
    assert.match(widgetsJs, /function chartDataUrl\(/);
    assert.match(widgetsJs, /renderer:'canvas'/);
    assert.match(widgetsJs, /getDataURL\(\{type:'png'/);

    // Export converts CSS Grid / Flex structures & SVGs to Outlook-native tables and PNGs before calling ReportMsgExport.download
    assert.match(exportJs, /async function prepareEmailSheet\(/);
    assert.match(exportJs, /function convertMetaToEmailTable\(/);
    assert.match(exportJs, /function convertGridsToEmailTables\(/);
    assert.match(exportJs, /function convertInnerMultiColumnToTables\(/);
    assert.match(exportJs, /function convertNavItemsToEmailTables\(/);
    assert.match(exportJs, /convertMetaToEmailTable\([\s\S]{0,160}convertInnerMultiColumnToTables\([\s\S]{0,160}convertNavItemsToEmailTables\(/);
    assert.match(exportJs, /async function svgElementToPng\(/);
    assert.match(exportJs, /window\.ReportMsgExport\?\.download/);
    assert.match(exportJs, /AiReportWidgets\.chartDataUrl/);
});

test('ai-report MSG export generates a valid Outlook .msg compound document with CID inline PNG charts', async () => {
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use('/api/report-msg', require('../backend/routes/report-msg'));

    // Minimal 1x1 PNG fixture representing a rasterized ECharts chart + logo
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const html = `<!doctype html><html><body>
        <table role="presentation" width="1280" align="center" cellpadding="0" cellspacing="0" border="0" style="width:1280px;border-collapse:collapse;">
            <tr><td style="border:2px solid #22364b;padding:4px;background:#ffffff;" bgcolor="#ffffff">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
                    <tr><td style="border:1px solid #22364b;padding:36px 44px;background:#ffffff;" bgcolor="#ffffff">
                        <h1 style="margin:0;color:#132c45;text-align:center;">网络交付与运维月报</h1>
                        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
                            <tr><td bgcolor="#f3f7fb" style="padding:8px 10px;border:1px solid #dbe4ed;">报告周期</td><td style="padding:8px 10px;border:1px solid #dbe4ed;">2026-12</td></tr>
                        </table>
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;table-layout:fixed;">
                            <tr>
                                <td width="60%" valign="top" style="width:60%;vertical-align:top;"><img src="cid:report-image-0@tools-platform" width="600" height="300" style="display:block;width:600px;max-width:100%;height:auto;border:0;"></td>
                                <td width="40%" valign="top" style="width:40%;vertical-align:top;padding-left:12px;"><table width="100%" style="border-collapse:collapse;"><tr><th bgcolor="#e6f0fa">指标</th><th bgcolor="#e6f0fa">数值</th></tr><tr><td>回传率</td><td>98.6<small>%</small></td></tr></table></td>
                            </tr>
                        </table>
                    </td></tr>
                </table>
            </td></tr>
        </table>
    </body></html>`;

    const payload = {
        subject: 'AI 月报 2026-12',
        html,
        text: '网络交付与运维月报 2026-12 回传率 98.6%',
        inlineImages: [
            { cid: 'report-image-0@tools-platform', filename: 'report-image-0.png', data: pngBase64 }
        ]
    };
    const envelope = Buffer.from(encodeURIComponent(JSON.stringify(payload))).toString('base64');
    const response = await request(app)
        .post('/api/report-msg/export')
        .send({ envelope })
        .buffer(true)
        .parse((res, cb) => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => cb(null, Buffer.concat(chunks)));
        });

    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'application/vnd.ms-outlook');
    assert.equal(response.body.subarray(0, 8).toString('hex'), 'd0cf11e0a1b11ae1');

    const compound = CFB.read(response.body, { type: 'buffer' });
    const htmlStream = Buffer.from(CFB.find(compound, '/__substg1.0_10130102').content).toString('utf8');
    assert.match(htmlStream, /cid:report-image-0@tools-platform/);
    assert.match(htmlStream, /网络交付与运维月报/);
    assert.match(htmlStream, /table-layout:fixed/);
    assert.doesNotMatch(htmlStream, /<svg\b/i, 'Outlook MSG HTML must not depend on raw inline SVG');

    const attachCid = Buffer.from(CFB.find(compound, '/__attach_version1.0_#00000000/__substg1.0_3712001F').content)
        .toString('utf16le').replace(/\0+$/, '');
    assert.equal(attachCid, 'report-image-0@tools-platform');
});
