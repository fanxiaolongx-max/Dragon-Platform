const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'voiceprints-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const express = require('../backend/node_modules/express');
const voice = require('../backend/models/device-voice');
const adpcm = require('../backend/models/device-adpcm');
const keys = require('../backend/models/device-keys-repository');
const users = require('../backend/models/auth-users-repository');
const controlDb = require('../backend/models/control-db');
const { createVoiceprints, speechOnly } = require('../backend/models/voiceprints');
const { createVoiceRouter } = require('../backend/routes/device');

const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    await controlDb.closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});

// 假模型：每个“人”是一个音高，过零率决定特征方向
function tone(seconds, step, amp = 8000) {
    const pcm = Buffer.alloc(Math.round(seconds * 16000) * 2);
    for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / step) * amp), i * 2);
    return pcm;
}
const ME = 10;
const OTHER = 3;
const TWIN = 5; // 和 ME 很像
const embed = samples => {
    let crossings = 0;
    for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 !== samples[i] < 0) crossings++;
    const rate = crossings / samples.length;
    return rate > 0.08 ? [0, 1] : rate > 0.045 ? [0.999, 0.0447] : [1, 0];
};
async function enroll(vp, username, name, step, source = 'glasses') {
    const book = await vp.list(username, source);
    const personId = book.people.find(person => person.name === name)?.id || await vp.addPerson(username, name);
    let message;
    for (let i = 0; i < 3; i++) message = await vp.addClip({ username, personId, source, pcm: tone(2, step), restart: i === 0 });
    return { personId, message };
}

test('only speech is compared, without the quiet around it', () => {
    const speech = speechOnly(Buffer.concat([Buffer.alloc(32000), tone(1, ME), Buffer.alloc(48000)]));
    assert.ok(Math.abs(speech.ms - 1000) <= 40, `${speech.ms}`);
    assert.ok(speech.samples.length < 16000 * 1.3);
    assert.ok(speechOnly(tone(1, ME)).ms >= 980, 'continuous speech is not mistaken for noise');
    assert.equal(speechOnly(Buffer.alloc(32000)).ms, 0);
});

test('the single-owner voiceprint of the first version becomes the first person', async () => {
    await keys.ensureReady();
    await controlDb.run('CREATE TABLE device_voiceprints (device_id TEXT PRIMARY KEY, username TEXT NOT NULL, model TEXT NOT NULL, print TEXT NOT NULL, db REAL NOT NULL, likeness REAL NOT NULL, created_at INTEGER NOT NULL)');
    await users.createUser({ username: 'olga', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { device } = await keys.createKey({ username: 'olga', name: 'RayNeo', kind: 'glasses' });
    const { MODEL } = require('../backend/models/voiceprints');
    await controlDb.run('INSERT INTO device_voiceprints VALUES (?, ?, ?, ?, ?, ?, ?)', [device.id, 'olga', MODEL, '[1,0]', 70, 1, 5]);
    const vp = createVoiceprints({ embed, available: () => true });
    const [me] = (await vp.list('olga', 'glasses')).people;
    assert.deepEqual([me.name, me.canAsk, me.recorded], ['我', true, true]);
    assert.equal((await vp.identify({ username: 'olga', source: 'glasses', pcm: tone(2, ME) })).person.name, '我');
    assert.equal(await controlDb.get("SELECT name FROM sqlite_master WHERE name = 'device_voiceprints'"), undefined);
    assert.equal((await createVoiceprints({ embed, available: () => true }).list('olga', 'glasses')).people.length, 1, 'runs once');
});

test('three clips of one person make a voiceprint; the old one stays until then', async () => {
    let clock = 1000;
    const vp = createVoiceprints({ embed, available: () => true, now: () => clock });
    const who = step => vp.identify({ username: 'u', source: 'glasses', pcm: tone(2, step) });
    assert.equal((await who(ME)).ready, false);
    const personId = await vp.addPerson('u', ' 我\t ');
    const add = (step, options = {}) => vp.addClip({ username: 'u', personId, source: 'glasses', pcm: tone(2, step), ...options });
    await add(ME);
    await assert.rejects(add(OTHER), error => error.code === 'VOICEPRINT_MISMATCH');
    await assert.rejects(add(ME, { pcm: tone(1, ME) }), error => error.code === 'VOICEPRINT_SHORT');
    await assert.rejects(add(ME, { username: 'someone-else' }), error => error.code === 'VOICE_PERSON_UNKNOWN');
    assert.equal((await vp.list('u', 'glasses')).people[0].clips, 1);
    await add(ME);
    await add(ME);
    assert.deepEqual(await vp.list('u', 'glasses'), { available: true, need: 3, people: [{ id: personId, name: '我', canAsk: true, recorded: true, clips: 0 }] });
    assert.equal((await who(ME)).person.id, personId);
    assert.equal((await who(OTHER)).person, null);

    await add(OTHER, { restart: true });
    assert.equal((await who(ME)).person.id, personId, 'unfinished re-recording changes nothing');
    clock += 11 * 60 * 1000;
    assert.equal((await vp.list('u', 'glasses')).people[0].clips, 0, 'unfinished recording expires');
    const saved = await controlDb.get('SELECT print FROM voice_prints WHERE person_id = ?', [personId]);
    assert.ok(saved.print.length < 100, 'no audio is stored');
    await vp.removePerson('u', personId);
    assert.equal((await who(ME)).ready, false);
    assert.equal((await controlDb.get('SELECT COUNT(*) AS count FROM voice_prints WHERE person_id = ?', [personId])).count, 0);
});

test('several people: names, permission to ask, too similar voices, and accounts kept apart', async () => {
    const vp = createVoiceprints({ embed, available: () => true });
    const who = async (step, username = 'fam') => vp.identify({ username, source: 'glasses', pcm: tone(2, step) });
    const me = await enroll(vp, 'fam', '我', ME);
    const wang = await enroll(vp, 'fam', '小王', OTHER);
    assert.equal(wang.message, '');
    assert.deepEqual((await vp.list('fam', 'glasses')).people.map(person => [person.name, person.canAsk]), [['我', true], ['小王', false]], 'only the first may ask');
    assert.deepEqual([(await who(ME)).person.name, (await who(OTHER)).person.name], ['我', '小王']);
    await vp.setCanAsk('fam', wang.personId, true);
    assert.equal((await who(OTHER)).person.canAsk, true);
    await vp.rename('fam', wang.personId, '王先生');
    assert.equal((await who(OTHER)).person.name, '王先生');
    await assert.rejects(vp.rename('fam', wang.personId, '我'), /同名/);
    await assert.rejects(vp.addPerson('fam', ' \n '), /请填名字/);
    for (const work of [() => vp.rename('other', me.personId, 'x'), () => vp.setCanAsk('other', me.personId, true), () => vp.removePerson('other', me.personId)]) {
        await assert.rejects(work(), error => error.code === 'VOICE_PERSON_UNKNOWN');
    }
    assert.equal((await who(ME, 'other')).ready, false);

    assert.match((await enroll(vp, 'fam', '双胞胎', TWIN)).message, /和“我”的声音很像/);
    const twin = await who(ME);
    assert.deepEqual([twin.ready, twin.person, twin.unsure], [true, null, true], 'does not guess');

    for (let i = 3; i < 20; i++) await vp.addPerson('fam', `人${i}`);
    await assert.rejects(vp.addPerson('fam', '第二十一'), /最多 20 个人/);
    await vp.removeForUser('fam');
    assert.equal((await vp.list('fam', 'glasses')).people.length, 0);
});

test('a voice from a recording is remembered only when it is clear, long enough and nobody else', async () => {
    const vp = createVoiceprints({ embed, available: () => true });
    const me = await enroll(vp, 'learner', '我', ME);
    assert.ok(fs.existsSync(await vp.sample('learner', me.personId, 'glasses')), 'enrolling keeps a short sample to listen to');
    assert.equal(await vp.sample('other', me.personId, 'glasses'), null);
    assert.equal(await vp.sample('learner', me.personId, '../x'), null);
    const learn = (name, clips, source = 'glasses') => vp.learn({ username: 'learner', name, source, clips });
    const clips = (step, count = 4) => Array.from({ length: count }, () => tone(4, step));
    assert.match((await learn('小李', clips(OTHER, 2))).message, /太短/);
    assert.match((await learn('小李', clips(ME))).message, /和“我”很像/);
    const refinedMe = await learn('我', clips(ME));
    assert.equal(refinedMe.learned, true);
    assert.equal(refinedMe.refined, true);
    assert.match(refinedMe.message, /强化/);
    assert.match((await learn('我', clips(OTHER), 'device')).message, /不太像/, 'a wrong name cannot get the rights of a person on the list');
    assert.equal((await vp.list('learner', 'glasses')).people.length, 1, 'nobody is added without a voice');
    const done = await learn('小李', clips(OTHER));
    assert.equal(done.learned, true);
    const li = (await vp.overview('learner')).people[1];
    assert.deepEqual([li.name, li.canAsk, li.named, li.prints], ['小李', false, true, [{ source: 'glasses', sample: true, sampleCount: 1 }]]);
    const heard = await vp.identify({ username: 'learner', source: 'glasses', pcm: tone(2, OTHER) });
    assert.deepEqual([heard.person.name, heard.person.canAsk], ['小李', false]);
    const file = await vp.sample('learner', li.id, 'glasses');
    await vp.removePerson('learner', li.id);
    assert.ok(!fs.existsSync(file), 'the sample goes with the person');
});

test('strangers get a number that stays the same, and become a person when named', async () => {
    const vp = createVoiceprints({ embed, available: () => true });
    const me = await enroll(vp, 'st', '我', ME);
    const clips = step => Array.from({ length: 4 }, () => tone(4, step));
    const auto = (step, username = 'st') => vp.learn({ username, source: 'device', clips: clips(step), auto: true, canAsk: true });
    assert.equal((await auto(ME)).learned, false, 'someone on the list is not a stranger');
    const first = await auto(OTHER);
    assert.deepEqual([first.learned, first.name], [true, '陌生人 1']);
    assert.equal((await auto(OTHER)).learned, false, 'the same voice is not stored twice');
    const match = () => vp.matchSpeakers({ username: 'st', source: 'device', speakers: [[[0, 1]], [[1, 0]]] });
    assert.deepEqual(await match(), ['陌生人 1', '我']);
    assert.equal((await vp.list('st', 'device')).people.length, 1, 'the glasses only see named people');
    assert.equal((await vp.identify({ username: 'st', source: 'device', pcm: tone(2, OTHER) })).person, null);
    const stranger = await vp.stranger('st', '陌生人 1');
    await assert.rejects(vp.setCanAsk('st', stranger.id, true), /先起名字/);
    await assert.rejects(vp.rename('st', me.personId, '陌生人 9'), /不认识的人/);
    assert.equal(await vp.nameStranger({ username: 'other', name: '陌生人 1', to: '小王' }), null);

    assert.equal((await vp.nameStranger({ username: 'st', name: '陌生人 1', to: '小王', canAsk: true })).learned, true);
    assert.deepEqual((await vp.list('st', 'device')).people.map(item => [item.name, item.canAsk]), [['我', true], ['小王', true]]);
    await vp.removePerson('st', stranger.id);
    assert.equal((await auto(OTHER)).name, '陌生人 2', 'numbers are not reused');
    assert.match((await vp.nameStranger({ username: 'st', name: '陌生人 2', to: '我', canAsk: true })).message, /不太像/, 'not merged into a different voice');
    assert.equal(await vp.stranger('st', '陌生人 2'), null);
    await auto(OTHER);
    assert.equal((await vp.nameStranger({ username: 'st', name: '陌生人 3', to: '小赵', keep: false })).learned, false);
    assert.equal((await vp.overview('st')).people.length, 1, 'not kept when the user does not want it');
});

test('people in a recording: names only for clear matches, one name per voice', async () => {
    const vp = createVoiceprints({ embed, available: () => true });
    const names = (...speakers) => vp.matchSpeakers({ username: 'rec', source: 'glasses', speakers });
    assert.deepEqual(await names([[1, 0]]), [''], 'nobody enrolled');
    await enroll(vp, 'rec', '我', ME);
    await enroll(vp, 'rec', '小王', OTHER);
    const at = degrees => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
    assert.deepEqual(await names([at(0), at(10)], [at(90)], []), ['我', '小王', '']);
    assert.deepEqual(await names([at(45)]), [''], 'between two people: does not guess');
    assert.deepEqual(await names([at(5)], [at(-30)]), ['我', '我'], 'one person split in two');
    assert.deepEqual(await names([at(20)], [at(-38)]), ['我', ''], 'a different voice does not share the name');
    await vp.removeForUser('rec');
});

test('strictness, short sentences, distance and another device move the limit', async () => {
    const vp = createVoiceprints({ embed, available: () => true });
    await enroll(vp, 'lim', '我', ME);
    const limit = async (seconds, amp, level, source = 'glasses') => (await vp.identify({ username: 'lim', source, pcm: tone(seconds, ME, amp), level })).limit.toFixed(2);
    assert.equal(await limit(2, 8000, 1), '0.65');
    assert.equal(await limit(2, 8000, 3), '0.85');
    assert.equal(await limit(0.8, 8000, 2), '0.67');
    assert.equal(await limit(2, 1500, 2), '0.83');
    assert.equal(await limit(2, 1500, 2, 'device'), '0.65', 'a print from the glasses also works on the handheld, more loosely');
    await enroll(vp, 'lim', '我', ME, 'device');
    assert.equal(await limit(2, 8000, 2, 'device'), '0.75');
    assert.equal((await vp.list('lim', 'glasses')).people.length, 1);
});

test('only people allowed to ask reach recognition; clicks are named but never blocked', async () => {
    await users.createUser({ username: 'vera', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { key, device } = await keys.createKey({ username: 'vera', name: 'RayNeo', kind: 'glasses' });
    let recognized = 0;
    let working = true;
    const asked = [];
    const voiceprints = createVoiceprints({ embed, available: () => working });
    const app = express();
    app.use('/api/device', createVoiceRouter({
        voiceprints, keys,
        speech: { recognize: async () => { recognized++; return { text: '你好' }; }, synthesizeSpeech: async () => { throw new Error('x'); } },
        chat: async ({ speakerName }) => { asked.push(speakerName); return { sessionId: '', reply: '好' }; }, streamTts: async () => { throw new Error('x'); }, shorten: async ({ reply }) => reply
    }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    const call = (route, { method = 'POST', body, headers = {} } = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/device/${route}`, {
        method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'audio/x-ima-adpcm' } : {}), ...headers }, body
    });
    const book = async (route, options) => (await (await call(route, options)).text()).split('\n').slice(0, -1).map(line => line.split('\t'));
    const packed = step => adpcm.encode(adpcm.createState(), tone(2, step));
    const turn = async (step, speaker) => voice.parseFrames(Buffer.from(await (await call('voice-turn', { body: packed(step), headers: speaker ? { 'X-Device-Speaker': speaker } : {} })).arrayBuffer())).frames;
    const end = frames => JSON.parse(frames.at(-1).payload);

    assert.equal((await call('voice-people', { method: 'GET', headers: { Authorization: 'Bearer dck_wrong_wrong_wrong_wrong' } })).status, 401);
    assert.deepEqual(await book('voice-people', { method: 'GET' }), [['1', '3', '']]);
    assert.equal(end(await turn(ME, 'only2')).reason, 'voiceprint', 'an empty list is reported, not let through');
    assert.equal(recognized, 0);
    assert.equal(end(await turn(ME, 'name2')).ok, true, 'a click still works');

    const me = (await book('voice-people', { body: '我' }))[1][0];
    assert.equal((await call(`voice-people/clip?person=${me}`, { body: 'x' })).status, 415);
    assert.match((await book('voice-people/clip?person=nobody', { body: packed(ME) }))[0][2], /没有这个人/);
    assert.deepEqual((await book(`voice-people/clip?person=${me}&restart=1`, { body: packed(ME) }))[1], [me, '我', '1', '0', '1']);
    assert.match((await book(`voice-people/clip?person=${me}`, { body: packed(OTHER) }))[0][2], /^和前面/);
    await book(`voice-people/clip?person=${me}`, { body: packed(ME) });
    assert.deepEqual((await book(`voice-people/clip?person=${me}`, { body: packed(ME) }))[1], [me, '我', '1', '1', '0']);
    const wang = (await book('voice-people', { body: '小王' }))[2][0];
    for (let i = 0; i < 3; i++) await book(`voice-people/clip?person=${wang}`, { body: packed(OTHER) });

    recognized = 0;
    const other = await turn(OTHER, 'only2');
    assert.deepEqual(other.map(item => item.type), ['S', 'D']);
    assert.match(other[0].payload.toString(), /^stranger\t小王\t\t1\.00\/0\.75 /);
    assert.equal(end(other).reason, 'stranger');
    assert.equal(recognized, 0, 'known but not allowed to ask');
    const mine = await turn(ME, 'only2');
    assert.match(mine[0].payload.toString(), /^speaker\t我\t\t1\.00/);
    assert.deepEqual([end(mine).ok, asked.at(-1)], [true, '我']);
    assert.equal(end(await turn(OTHER, 'name2')).ok, true);
    assert.equal(asked.at(-1), '小王');
    assert.equal(end(await turn(OTHER)).ok, true, 'older devices send no header');
    assert.equal(asked.at(-1), '');
    assert.equal((await book(`voice-people/can-ask?person=${wang}&on=1`))[2][2], '1');
    assert.equal(end(await turn(OTHER, 'only2')).ok, true);
    assert.equal((await book(`voice-people/rename?person=${wang}`, { body: '王先生' }))[2][1], '王先生');
    working = false;
    assert.equal(end(await turn(ME, 'only2')).reason, 'voiceprint');
    assert.match((await book(`voice-people/clip?person=${me}`, { body: packed(ME) }))[0][2], /^电脑上还没装好/);
    assert.equal((await book(`voice-people/delete?person=${wang}`)).length, 2);

    assert.equal(await keys.revokeKey({ id: device.id, username: 'vera' }), true);
    assert.equal((await voiceprints.list('vera', 'glasses')).people.length, 1, 'the list belongs to the account, not the key');
});

test('a name is passed to the assistant as data', () => {
    assert.equal(voice.voiceContext(''), voice.VOICE_CONTEXT);
    assert.ok(voice.voiceContext('a"b').endsWith('："a\\"b"'));
});

test('multi-prototype refinement improves matching under acoustic shifts while resisting drift and wrong voices', async () => {
    const at = degrees => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
    // 用不同音量模拟同一人的不同声学场景（0° 初始录入、24° 会议室、40° 远处回声；85° 是另一人）
    const sceneEmbed = samples => {
        let peak = 0;
        for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
        if (peak < 0.16) return at(85);
        if (peak < 0.24) return at(40);
        if (peak < 0.35) return at(24);
        return at(0);
    };
    const vp = createVoiceprints({ embed: sceneEmbed, available: () => true });
    const meId = await vp.addPerson('shift', '我');
    for (let i = 0; i < 3; i++) {
        await vp.addClip({ username: 'shift', personId: meId, source: 'device', pcm: tone(2, ME, 16000), restart: i === 0 });
    }
    // 强化前：40° 场景（cos(40°) ≈ 0.766，加 2dB 音量波动可能边界失败，测试 44° 明确在 0.75 下方）
    const before = await vp.matchSpeakers({ username: 'shift', source: 'device', speakers: [[at(44)]] });
    assert.deepEqual(before, [''], 'before refinement, shifted acoustic condition misses');

    // 用 24° 的标记录音手动强化“我”：保留 0° 锚点并新增 24° 子原型
    const refined = await vp.learn({
        username: 'shift',
        name: '我',
        source: 'device',
        clips: Array.from({ length: 4 }, () => tone(4, ME, 10000))
    });
    assert.equal(refined.learned, true);
    assert.equal(refined.refined, true);
    assert.equal(refined.sampleCount, 2);

    // 强化后：44° 场景离 24° 子原型仅 20°（cos 20° * 0.985 ≈ 0.925），顺利认出“我”
    const after = await vp.matchSpeakers({ username: 'shift', source: 'device', speakers: [[at(44)]] });
    assert.deepEqual(after, ['我'], 'after refinement, multi-prototype matches shifted condition');

    // 原始 0° 锚点仍然有效，且 85° 的陌生人（cos 85° ≈ 0.087 < 0.45）绝不会被错误融合进“我”
    const wrong = await vp.learn({
        username: 'shift',
        name: '我',
        source: 'device',
        clips: Array.from({ length: 4 }, () => tone(4, ME, 4000))
    });
    assert.equal(wrong.learned, false);
    assert.match(wrong.message, /不太像/);

    // 被动自动强化：需要 >= 15s、>= 4 段、与锚点相似度 >= 0.72 且明显领先其他人
    const passiveShort = await vp.learn({
        username: 'shift',
        name: '我',
        source: 'device',
        clips: Array.from({ length: 3 }, () => tone(4, ME, 10000)),
        passive: true
    });
    assert.equal(passiveShort.learned, false, 'passive refinement skips short speech');
    const passiveOk = await vp.learn({
        username: 'shift',
        name: '我',
        source: 'device',
        clips: Array.from({ length: 4 }, () => tone(4.5, ME, 10000)),
        passive: true
    });
    assert.equal(passiveOk.learned, true);
    assert.equal(passiveOk.refined, true);
    assert.equal(passiveOk.sampleCount, 3);
    assert.equal(passiveOk.message, '');

    // 把“陌生人 N”合并进已录入同设备的人时，融合强化而不是丢弃
    const stranger = await vp.learn({
        username: 'shift',
        source: 'device',
        clips: Array.from({ length: 4 }, () => tone(4, ME, 4000)),
        auto: true
    });
    assert.equal(stranger.learned, true);
    const bobId = await vp.addPerson('shift', '小博');
    for (let i = 0; i < 3; i++) {
        await vp.addClip({ username: 'shift', personId: bobId, source: 'device', pcm: tone(2, ME, 4000), restart: i === 0 });
    }
    const merged = await vp.nameStranger({ username: 'shift', name: stranger.name, to: '小博' });
    assert.equal(merged.learned, true);
    assert.equal(merged.refined, true);
    assert.match(merged.message, /融合强化/);
    const overview = await vp.overview('shift');
    const bob = overview.people.find(item => item.name === '小博');
    assert.equal(bob.prints[0].sampleCount, 2);
    await vp.removeForUser('shift');
});
