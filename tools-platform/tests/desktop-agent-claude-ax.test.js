// Claude Desktop UI-automation send path, driven by a fake accessibility driver.
// No real window is touched: each fake action changes an in-memory window model.
const test = require('node:test'), assert = require('node:assert/strict');
const claude = require('../backend/models/desktop-agents/claude-desktop');

const TARGET = { id: 'local_22222222-2222-4222-8222-222222222222', title: 'Native Claude title' };
function fakeWindow(overrides = {}) {
    const w = { current: 'Another chat', rows: ['新建', '搜索', 'Another chat', 'Native Claude title 由 Claude 从 Parent 发起', 'Native Claude title 2'], composers: ['\n'], busy: false, opens: {}, calls: [], ...overrides };
    const snapshot = () => ({ ok: true, frontmost: w.calls.includes('paste'), elements: [
        { role: 'AXHeading', title: 'Claude Code', desc: '' },
        ...w.rows.map(title => ({ role: 'AXButton', title, desc: '' })),
        ...(w.current ? [{ role: 'AXHeading', title: '', desc: w.current }, { role: 'AXButton', title: '', desc: w.current + '，重命名会话' }] : []),
        { role: 'AXHeading', title: '您说：earlier message', desc: '' },
        ...w.composers.map(value => ({ role: 'AXTextArea', title: '', desc: '提示词', value })),
        ...(w.busy ? [{ role: 'AXButton', title: '', desc: '停止' }] : []),
        ...(w.modelLabel ? [{ role: 'AXPopUpButton', title: w.modelLabel, desc: '' }] : [])
    ] });
    w.driver = {
        status: async () => ({ ok: true, trusted: w.trusted ?? true, running: w.running ?? true }),
        snapshot: async () => { w.calls.push('snapshot'); return snapshot(); },
        press: async title => { w.calls.push('press:' + title); w.current = w.opens[title] ?? title.replace(/ 由 Claude 从 .*$/, ''); return { ok: true, previous: 'com.tencent.xinWeChat' }; },
        paste: async text => { w.calls.push('paste'); w.composers = [w.pasteResult ?? text + '\n']; if (w.switchAfterPaste) w.current = 'Another chat'; return { ok: true, previous: w.calls.some(c => c.startsWith('press:')) ? 'com.anthropic.claudefordesktop' : 'com.google.Chrome' }; },
        clear: async () => { w.calls.push('clear'); w.composers = ['\n']; return { ok: true }; },
        restore: async previous => { w.calls.push('restore:' + previous); return { ok: true }; },
        submit: async previous => { w.calls.push('submit:' + previous); w.composers = ['\n']; return { ok: true }; }
    };
    return w;
}
const send = (w, text = 'Hello Claude') => claude.send(TARGET, text, { driver: w.driver, wait: async () => { } });

test('parse finds the session heading, sidebar rows, composer and the stop button', () => {
    const view = claude.parse({ frontmost: true, elements: [
        { role: 'AXHeading', title: '导航', desc: '' }, { role: 'AXButton', title: 'Chat A', desc: '' },
        { role: 'AXHeading', title: '', desc: 'Chat A' }, { role: 'AXButton', title: '', desc: 'Chat A，重命名会话' },
        { role: 'AXHeading', title: 'Claude 已回复：done', desc: '' }, { role: 'AXTextArea', title: '', desc: '提示词', value: '\n' }, { role: 'AXButton', title: '', desc: '停止' }
    ] });
    assert.deepEqual(view, { frontmost: true, current: 'Chat A', rows: ['Chat A'], composers: ['\n'], busy: true, model: '' });

    // Newer Claude sets title === desc on the session heading
    const newerView = claude.parse({ frontmost: true, elements: [
        { role: 'AXHeading', title: '导航', desc: '' }, { role: 'AXButton', title: 'Chat A', desc: '' },
        { role: 'AXHeading', title: 'Chat A', desc: 'Chat A' }, { role: 'AXButton', title: '', desc: 'Chat A，重命名会话' },
        { role: 'AXHeading', title: 'Claude 已回复：done', desc: '' }, { role: 'AXTextArea', title: '', desc: '提示词', value: '\n' }
    ] });
    assert.equal(newerView.current, 'Chat A');

    assert.equal(claude.rowFor(['Chat A', 'Chat A 由 Claude 从 X 发起'].slice(1), 'Chat A'), 'Chat A 由 Claude 从 X 发起');
    assert.throws(() => claude.rowFor(['Chat A', 'Chat A 由 Claude 从 X 发起'], 'Chat A'), { code: 'DESKTOP_TARGET_UNCONFIRMED' });
    assert.throws(() => claude.rowFor(['Chat B'], 'Chat A'), { code: 'DESKTOP_TARGET_UNCONFIRMED' });
});

test('status stays read-only unless enabled, and reports permission and running state', async () => {
    assert.equal((await claude.status({}, { driver: fakeWindow().driver })).canSend, false);
    assert.match((await claude.status({ claudeAutomation: true }, { driver: fakeWindow({ trusted: false }).driver })).reason, /辅助功能/);
    assert.match((await claude.status({ claudeAutomation: true }, { driver: fakeWindow({ running: false }).driver })).reason, /未运行/);
    assert.equal((await claude.status({ claudeAutomation: true }, { driver: fakeWindow().driver })).canSend, true);
    const broken = { status: async () => { throw Object.assign(Error('需要 Xcode 命令行工具'), { code: 'DESKTOP_UNSUPPORTED' }); } };
    assert.deepEqual(await claude.status({ claudeAutomation: true }, { driver: broken }), { canSend: false, reason: '需要 Xcode 命令行工具' });
});

test('opens the exact session, confirms the heading and composer, then sends and switches back', async () => {
    const w = fakeWindow();
    await send(w);
    assert.deepEqual(w.calls.filter(c => c !== 'snapshot'), ['press:Native Claude title 由 Claude 从 Parent 发起', 'paste', 'submit:com.tencent.xinWeChat'], 'focus returns to the app used before Claude was opened');
    const already = fakeWindow({ current: TARGET.title });
    await send(already);
    assert.equal(already.calls.some(c => c.startsWith('press:')), false, 'an already open session is not re-opened');
    assert.equal(already.calls.at(-1), 'submit:com.google.Chrome');
});

test('nothing is typed when the target cannot be confirmed or the session is not ready', async () => {
    const cases = [
        [{ rows: ['Native Claude title', 'Native Claude title 由 Claude 从 X 发起'] }, 'DESKTOP_TARGET_UNCONFIRMED'],
        [{ rows: ['Something else'] }, 'DESKTOP_TARGET_UNCONFIRMED'],
        [{ opens: { 'Native Claude title 由 Claude 从 Parent 发起': 'Wrong chat' } }, 'DESKTOP_TARGET_UNCONFIRMED'],
        [{ current: TARGET.title, composers: ['half-written draft'] }, 'DESKTOP_DRAFT'],
        [{ current: TARGET.title, busy: true }, 'DESKTOP_BUSY'],
        [{ current: TARGET.title, composers: ['\n', '\n'] }, 'DESKTOP_TARGET_UNCONFIRMED']
    ];
    for (const [state, code] of cases) {
        const w = fakeWindow(state);
        await assert.rejects(send(w), { code }, JSON.stringify(state));
        assert.equal(w.calls.includes('paste'), false, 'no input for ' + JSON.stringify(state));
        assert.equal(w.calls.some(c => c.startsWith('submit')), false);
        if (w.calls.some(c => c.startsWith('press:')))
            assert.equal(w.calls.at(-1), 'restore:com.tencent.xinWeChat', 'a refused send hands the foreground back');
    }
});

test('a composer that does not read back the exact text is cleared, and a switched session is never submitted', async () => {
    const mismatch = fakeWindow({ current: TARGET.title, pasteResult: 'Hello Cl' });
    await assert.rejects(send(mismatch), /未发送/);
    assert.equal(mismatch.calls.some(c => c.startsWith('submit')), false);
    assert.equal(mismatch.calls.includes('clear'), true, 'failed paste into an empty composer cleans up after itself');
    assert.deepEqual(mismatch.composers, ['\n']);
    assert.equal(mismatch.calls.at(-1), 'restore:com.google.Chrome');
    const switched = fakeWindow({ current: TARGET.title, switchAfterPaste: true });
    await assert.rejects(send(switched), /未发送/);
    assert.equal(switched.calls.includes('clear'), false, 'never clear another session composer');
    assert.equal(switched.calls.at(-1), 'restore:com.google.Chrome');
});

test('retry clears only the unchanged paste left by a confirmed pre-submit focus failure', async () => {
    for (const edited of [false, true]) {
        const w = fakeWindow({ current: TARGET.title });
        const submit = w.driver.submit;
        w.driver.submit = async () => { throw Object.assign(Error('lost focus'), { code: 'DESKTOP_FOCUS' }); };
        await assert.rejects(send(w, 'Original message'), { code: 'DESKTOP_FOCUS' });
        assert.equal(w.calls.at(-1), 'restore:com.google.Chrome');
        assert.equal(w.calls.includes('clear'), false);
        w.driver.submit = submit;
        if (edited) {
            w.composers[0] += 'edited';
            await assert.rejects(send(w, 'New message'), { code: 'DESKTOP_DRAFT' });
            assert.equal(w.calls.includes('clear'), false);
        } else {
            await send(w, 'New message');
            assert.deepEqual(w.calls.filter(c => /^(clear|paste|submit)/.test(c)),
                ['paste', 'clear', 'paste', 'submit:com.google.Chrome']);
        }
    }
});

test('readback may merge empty paragraphs or shift leading spaces before newline without losing indentation', async () => {
    const expected='[DragonTAC:fixture]\n\nRules\n\n  exact indentation\n\n';
    const w=fakeWindow({current:TARGET.title,pasteResult:'[DragonTAC:fixture]\nRules\n  exact indentation'});
    await send(w,expected);
    assert.equal(w.calls.some(c=>c.startsWith('submit')),true);
    const json='问题：{\n  "format": "dragon-claw-chat-log",\n  "platform": {\n    "version": "1.0.572"\n  }\n}';
    const shifted=fakeWindow({current:TARGET.title,pasteResult:'问题：{  \n"format": "dragon-claw-chat-log",  \n"platform": {    \n"version": "1.0.572"  \n}\n}'});
    await send(shifted,json);
    assert.equal(shifted.calls.some(c=>c.startsWith('submit')),true);
    const changed=fakeWindow({current:TARGET.title,pasteResult:'[DragonTAC:fixture]\nRules\nwrong text'});
    await assert.rejects(send(changed,expected),{code:'DESKTOP_REJECTED'});
    assert.equal(changed.calls.some(c=>c.startsWith('submit')),false);
});

test('cold Electron controls are prepared before target lookup and preserve the original foreground', async () => {
    const w=fakeWindow(),snapshot=w.driver.snapshot;let prepared=false,emptyReads=0;
    w.driver.prepare=async()=>{w.calls.push('prepare');prepared=true;return {previous:'com.google.Chrome'};};
    w.driver.snapshot=async()=>{assert(prepared,'Never decide that a target is missing from an unprepared window');if(emptyReads++<2){w.calls.push('empty-snapshot');return {elements:[]};}return snapshot();};
    await send(w);
    assert.equal(w.calls[0],'prepare');
    assert.equal(w.calls.filter(c=>c==='empty-snapshot').length,2);
    assert.equal(w.calls.filter(c=>c==='paste').length,1);
    assert.equal(w.calls.at(-1),'submit:com.google.Chrome','Opening the target must not replace the original foreground with Claude');
});

test('a permanently empty accessibility tree is bounded and never receives input', async () => {
    const w=fakeWindow();let reads=0;
    w.driver.prepare=async()=>({previous:'com.google.Chrome'});
    w.driver.snapshot=async()=>{reads++;return {elements:[]};};
    await assert.rejects(send(w),{code:'DESKTOP_UI_NOT_READY'});
    assert(reads<=21);assert(!w.calls.includes('paste'));assert(!w.calls.some(c=>c.startsWith('press:')||c.startsWith('submit:')));
    assert.equal(w.calls.at(-1),'restore:com.google.Chrome');
});

test('after preparing, missing targets and existing drafts still refuse typing and restore focus', async () => {
    for(const state of [{rows:['Other chat']},{current:TARGET.title,composers:['retained draft']}]){
        const w=fakeWindow(state);w.driver.prepare=async()=>({previous:'com.google.Chrome'});
        await assert.rejects(send(w));assert(!w.calls.includes('paste'));assert(!w.calls.some(c=>c.startsWith('submit:')));
        assert.equal(w.calls.at(-1),'restore:com.google.Chrome');
    }
});

function choiceDriver() {
    const w = { calls: [], pending: { prompt: '要在单独的会话中启动吗？ 排查 WorkBuddy 的 TPS/TTFT 显示为空', options: ['在此处操作', '新建会话'] } };
    w.driver = {
        interaction: async title => { w.calls.push(['read', title]); return { available: true, pending: w.pending }; },
        choose: async args => { w.calls.push(['choose', args]); w.pending = null; return { status: 'accepted' }; }
    };
    return w;
}
test('session suggestion exposes the actual question and choices, then verifies before acting', async () => {
    const w = choiceDriver(), result = await claude.interaction(TARGET, { driver: w.driver });
    assert.equal(result.interactionAvailable, true);
    assert.deepEqual(result.interaction.options, w.pending.options);
    assert.match(result.interaction.prompt, /WorkBuddy/);
    assert.equal(w.calls.some(c => c[0] === 'choose'), false, 'polling never selects anything');
    assert.equal((await claude.choose(TARGET, { interactionId: result.interaction.id, option: '在此处操作' }, { driver: w.driver })).status, 'accepted');
    assert.deepEqual(w.calls.at(-1)[1], { title: TARGET.title, prompt: result.interaction.prompt, option: '在此处操作' });
    await assert.rejects(claude.choose(TARGET, { interactionId: result.interaction.id, option: '在此处操作' }, { driver: w.driver }), { code: 'DESKTOP_CHOICE_STALE' });
    assert.equal(w.calls.filter(c => c[0] === 'choose').length, 1, 'double click never replays a handled card');
});
test('changed question, options, session or forged button cannot be selected', async () => {
    for (const change of ['question', 'button', 'session', 'gone']) {
        const w = choiceDriver(), { interaction: p } = await claude.interaction(TARGET, { driver: w.driver });
        if (change === 'question') w.pending.prompt += ' changed';
        if (change === 'gone') w.pending = null;
        const row = change === 'session' ? { ...TARGET, id: 'another-session' } : TARGET;
        await assert.rejects(claude.choose(row, { interactionId: p.id, option: change === 'button' ? '跳过权限确认' : '新建会话' }, { driver: w.driver }), { code: 'DESKTOP_CHOICE_STALE' });
        assert.equal(w.calls.some(c => c[0] === 'choose'), false);
    }
    const w = choiceDriver(); w.pending.options = ['允许', '拒绝'];
    await assert.rejects(claude.interaction(TARGET, { driver: w.driver }), { code: 'DESKTOP_CHOICE_UNSUPPORTED' });
    await assert.rejects(claude.choose(TARGET, {} , { driver: w.driver }), { code: 'DESKTOP_CHOICE_INVALID' });
});
test('unavailable native window is explicit, and English session suggestions are supported', async () => {
    assert.deepEqual(await claude.interaction(TARGET, { driver: { interaction: async () => ({ available: false }) } }), { interaction: null, interactionAvailable: false });
    const w = choiceDriver(); w.pending = { prompt: 'Start in a separate session? Investigate TPS', options: ['Work here', 'New session'] };
    const { interaction: p } = await claude.interaction(TARGET, { driver: w.driver });
    await claude.choose(TARGET, { interactionId: p.id, option: 'Work here' }, { driver: w.driver });
    assert.equal(w.calls.at(-1)[1].option, 'Work here');
});


test('Claude switches the native model only after confirming the idle session and refuses failed readback', async () => {
    const w=fakeWindow({current:TARGET.title});
    w.driver.setModel=async args=>{assert.deepEqual(args,{model:'Sonnet 5.5',windowTitle:TARGET.title});w.calls.push('model');};
    await claude.send(TARGET,'After model change',{driver:w.driver,model:'Sonnet 5.5'});
    assert(w.calls.indexOf('model')<w.calls.indexOf('paste'));
    const failed=fakeWindow({current:TARGET.title});failed.driver.setModel=async()=>{throw Object.assign(Error('unconfirmed'),{code:'DESKTOP_MODEL_UNCONFIRMED'});};
    await assert.rejects(claude.send(TARGET,'Never fallback',{driver:failed.driver,model:'Sonnet 5.5'}),{code:'DESKTOP_MODEL_UNCONFIRMED'});
    assert(!failed.calls.includes('paste'));
});

test('Claude skips the native model menu when the composer already shows the chosen model', async () => {
    const same=fakeWindow({current:TARGET.title,modelLabel:'Sonnet 5.5'});
    same.driver.setModel=async()=>{same.calls.push('model');};
    await claude.send(TARGET,'Same model',{driver:same.driver,model:'Sonnet 5.5'});
    assert(!same.calls.includes('model'));assert(same.calls.includes('paste'));
    const other=fakeWindow({current:TARGET.title,modelLabel:'Sonnet 5'});
    other.driver.setModel=async()=>{other.calls.push('model');};
    await claude.send(TARGET,'Different version',{driver:other.driver,model:'Sonnet 5.5'});
    assert(other.calls.includes('model'),'Sonnet 5 must not count as Sonnet 5.5');
    assert.equal(claude.sameModel('Claude Opus 5.5','Opus 5.5'),true);
    assert.equal(claude.sameModel('','Opus 5.5'),false);
    // Claude Desktop appends effort labels such as "模型：Opus 4.8 中等" or "Model: Opus 4.8 Medium"
    const withEffort = fakeWindow({ current: TARGET.title, modelLabel: '模型：Opus 4.8 中等' });
    withEffort.driver.setModel = async () => { withEffort.calls.push('model'); };
    await claude.send(TARGET, 'Same model with effort', { driver: withEffort.driver, model: 'Opus 4.8' });
    assert(!withEffort.calls.includes('model'), 'effort suffix must not trigger an unnecessary native model switch');
    assert(withEffort.calls.includes('paste'));
    const enEffort = fakeWindow({ current: TARGET.title, modelLabel: 'Model: Opus 4.8 High' });
    enEffort.driver.setModel = async () => { enEffort.calls.push('model'); };
    await claude.send(TARGET, 'Same model English effort', { driver: enEffort.driver, model: 'Opus 4.8' });
    assert(!enEffort.calls.includes('model'));
    assert.equal(claude.sameModel('Opus 4.8 中等', 'Opus 4.8'), true);
    assert.equal(claude.sameModel('Opus 4.8 Medium', 'Opus 4.8'), true);
    assert.equal(claude.sameModel('Opus 4.8 中等', 'Opus 5.6'), false);
    assert.equal(claude.sameModel('Fable 5.2 需要用量额度', 'Fable 5.2'), true);
});

test('opens a hidden session by local ID and verifies its heading before pasting', async () => {
    for (const correct of [true, false]) {
        const w = fakeWindow({ rows: [] });
        w.driver.openSession = async id => {
            assert.equal(id, TARGET.id);
            w.current = correct ? TARGET.title : 'Unrelated session';
        };
        if (correct) await send(w);
        else await assert.rejects(send(w), { code: 'DESKTOP_TARGET_UNCONFIRMED' });
        assert.equal(w.calls.includes('paste'), correct);
    }
});

test('Claude folder permission and paused queue are reported before typing or waiting for a receipt', async () => {
    const w = fakeWindow({ current: TARGET.title, rows: ['重试', '打开系统设置', '立即发送', '移除消息'] });
    await assert.rejects(send(w), { code: 'DESKTOP_CLAUDE_PERMISSION' });
    assert.equal(w.calls.includes('paste'), false);
    await assert.rejects(claude.checkPending(TARGET, w.driver), { code: 'DESKTOP_CLAUDE_PERMISSION' });
    w.rows = ['Send now', 'Remove message'];
    await assert.rejects(claude.checkPending(TARGET, w.driver), { code: 'DESKTOP_PENDING' });
    w.current = 'Other';
    await claude.checkPending(TARGET, w.driver);
});

test('Claude desktop draft conflict reports draft metadata and supports send, aside, and clear actions', async () => {
    // 1. Default without draftAction exposes draft text & movable metadata
    const w0 = fakeWindow({ current: TARGET.title, composers: ['写到一半的草稿'] });
    await assert.rejects(
        claude.send(TARGET, '我的新消息', { driver: w0.driver, wait: async () => {} }),
        err => err.code === 'DESKTOP_DRAFT' &&
            err.draft?.text === '写到一半的草稿' &&
            err.draft?.movable === true &&
            err.draft?.provider === 'claudecode' &&
            err.draft?.sessionId === TARGET.id
    );

    // 2. draftAction='clear' clears draft and sends user's new message
    const wClear = fakeWindow({ current: TARGET.title, composers: ['旧草稿'] });
    const clearRes = await claude.send(TARGET, '直接发这条', { driver: wClear.driver, wait: async () => {}, draftAction: 'clear' });
    assert.deepEqual(clearRes, {});
    assert.deepEqual(wClear.calls.filter(c => /^(clear|paste|submit)/.test(c)), ['clear', 'paste', 'submit:com.google.Chrome']);

    // 3. draftAction='aside' clears draft, submits user message, then restores draft back into composer
    const wAside = fakeWindow({ current: TARGET.title, composers: ['稍后再发的草稿'] });
    wAside.driver.prepare = async () => ({ previous: 'com.google.Chrome' });
    const asideRes = await claude.send(TARGET, '插队消息', { driver: wAside.driver, wait: async () => {}, draftAction: 'aside' });
    assert.deepEqual(asideRes, {});
    assert.equal(wAside.composers[0].trim(), '稍后再发的草稿', 'draft must be put back into Claude composer');
    assert.equal(wAside.calls.at(-1), 'restore:com.google.Chrome');

    // 4. draftAction='send' submits the desktop draft first and returns { queue: true }
    const wSend = fakeWindow({ current: TARGET.title, composers: ['先发这段草稿'] });
    wSend.driver.prepare = async () => ({ previous: 'com.google.Chrome' });
    wSend.driver.submitDraft = async args => {
        wSend.calls.push('submit-draft:' + args.title);
        wSend.composers = ['\n'];
        wSend.busy = true;
        return { ok: true };
    };
    const sendRes = await claude.send(TARGET, '排在后面的消息', { driver: wSend.driver, wait: async () => {}, draftAction: 'send' });
    assert.deepEqual(sendRes, { queue: true });
    assert.equal(wSend.calls.includes('submit-draft:' + TARGET.title), true);
    assert.equal(wSend.calls.includes('paste'), false);

    // 5. If aside cannot restore the draft, draftLost preserves the original text
    const wLost = fakeWindow({ current: TARGET.title, composers: ['不能丢的草稿'] });
    let pasteCount = 0;
    const origPaste = wLost.driver.paste;
    wLost.driver.paste = async text => {
        pasteCount++;
        if (pasteCount === 2) throw new Error('window closed');
        return origPaste(text);
    };
    const lostRes = await claude.send(TARGET, '紧急消息', { driver: wLost.driver, wait: async () => {}, draftAction: 'aside' });
    assert.equal(lostRes.draftLost, '不能丢的草稿');
});
