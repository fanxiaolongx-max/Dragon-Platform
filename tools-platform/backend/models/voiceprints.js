'use strict';
// 声纹名单：认出是谁在说话。跟账号走，名下所有设备共用（智能眼镜、AI Passport；多人录音 speaker-segments.js 也用它）。
// - 完全在本机计算：可选组件 sherpa-onnx-node 和声纹模型放在数据目录的 voiceprint/ 下，不随应用捆绑，也不自动下载。
// - 存在控制库 voice_people（名字、能不能提问）和 voice_prints（声纹特征、音量）；每份声纹另存一小段样音（voiceprint/samples/），给本人在网页上试听，删人时一起删。
//   同一个人在不同类型的设备上可以各录一份：麦克风不同，声音特征也有差别。
// - 不是身份验证：录音或很像的声音可以骗过它。
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { createRequire } = require('module');
const { run, get, all } = require('./control-db');
const { getDataDir, DEFAULT_TENANT_ID } = require('./tenant-context');

const MODEL = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx';
const RATE = 16000;
const FRAME = RATE / 50;             // 20 ms
const NEED_CLIPS = 3;
const MIN_ENROLL_MS = 1500;          // 录入的每一句里至少要有这么久的说话声
const MIN_CHECK_MS = 300;
const MAX_MS = 10 * 1000;            // 更长的只看前面这么多，足够判断
const PENDING_MS = 10 * 60 * 1000;
const MAX_PEOPLE = 20;
const NAME_MAX = 12;
const MAX_STRANGERS = 50;            // 没起名的人最多留这么多，太久没再出现的先删
const MIN_LEARN_MS = 700;            // 从录音里记人时，每小段至少有这么久的说话声
const LEARNED_LIKENESS = 0.7;
const LEARN_MS = 10 * 1000;          // 从录音里记一个人，清楚的说话声至少要有这么久
const PASSIVE_LEARN_MS = 15 * 1000;  // 长录音自动强化熟人声纹：要求更长、更纯净的说话声
const PASSIVE_NEED_CLIPS = 4;
const PASSIVE_ANCHOR_MIN = 0.72;     // 自动强化必须和原始锚点非常像，绝不学歪
const PASSIVE_MARGIN = 0.15;         // 自动强化必须明显领先名单里的其他人
const REFINE_ANCHOR_MIN = 0.45;      // 手动标记强化已有声纹时的最低相似度防线
const MAX_PROTOTYPES = 5;            // 每人每设备保留最多 5 组不同场景/语气的声纹子原型（samples[0] 永远是原始锚点）
const PROTOTYPE_NOVELTY = 0.94;      // 与已有原型相似度低于此值才新增子原型，最大化覆盖不同环境/语气
const SAME_PERSON = 0.4;             // 录入时几句话之间至少这么像
// 松紧：1 宽松、2 适中、3 严格。允许比录入时几句话之间的相似度低这么多。
// 不用固定的分数线：同一个麦克风、同样的环境会让所有人的分数一起变高或变低。
const MARGINS = { 1: 0.35, 2: 0.25, 3: 0.15 };
const LOWEST = 0.35;                 // 再宽松也不低于它
const RECORDING_LOWEST = 0.5;        // 整段录音里认人的下限
const OTHER_DEVICE_EASE = 0.1;       // 用另一种设备录的声纹来比，分数会低一些
const CLOSE = 0.08;                  // 前两名差距小于它：分不清是谁
const ALIKE = 0.6;                   // 新录的人和别人这么像，提醒可能会认错
const SHORT_MS = 1200;               // 说得很短时特征不足，相似度天然偏低，放宽一点
const SHORT_EASE = 0.08;
const QUIET_DB = 12;                 // 比录入时小这么多，多半是远处的人，收紧一点
const QUIET_EXTRA = 0.08;

const UNKNOWN = /^(?:说话人|陌生人) \d+$/; // 说话人 N 只在一段录音里有效；陌生人 N 记下了声纹，在所有录音里是同一个人
const directory = () => path.join(getDataDir(DEFAULT_TENANT_ID), 'voiceprint');
const serviceError = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });

let extractor = null;
/** 声纹模型；没装好时返回 null。装好后不用重启，下次用到时加载。 */
function loadExtractor() {
    if (extractor) return extractor;
    const dir = directory();
    const model = path.join(dir, MODEL);
    if (!fs.existsSync(model)) return null;
    try {
        const { SpeakerEmbeddingExtractor } = createRequire(path.join(dir, 'package.json'))('sherpa-onnx-node');
        extractor = new SpeakerEmbeddingExtractor({ model, numThreads: 1, debug: false });
        return extractor;
    } catch (error) {
        console.error('[device] voiceprint engine failed to load:', error.message);
        return null;
    }
}

const unit = vector => {
    const size = Math.hypot(...vector);
    return size ? vector.map(value => value / size) : vector;
};
const similarity = (a, b) => a.length === b.length ? a.reduce((sum, value, i) => sum + value * b[i], 0) : 0;
const average = vectors => unit(vectors[0].map((_, i) => vectors.reduce((sum, vector) => sum + vector[i], 0)));
const blend = (a, b, alpha) => unit(a.map((value, i) => value * (1 - alpha) + b[i] * alpha));

function parseSamples(raw, fallback) {
    try {
        const parsed = raw ? JSON.parse(raw) : null;
        if (Array.isArray(parsed) && parsed.length && Array.isArray(parsed[0]) && parsed[0].length === fallback.length) {
            return parsed;
        }
    } catch (_) { /* fallback to single centroid */ }
    return [fallback];
}

/**
 * 融合新声纹到已有记录：
 * - samples[0] 始终保留为初始锚点，防止多轮更新后发生缓慢漂移；
 * - 中心向量采用有界加权融合（单次最大权重 28%），且融合后必须仍贴近锚点；
 * - 声学条件明显不同（如远近、房间、语种、语气变化）时追加子原型（最多 5 组），满额时替换最冗余的非锚点原型。
 */
function mergePrint(existing, { print, db, like, goodMs = LEARN_MS, nowAt }) {
    const oldCount = Math.max(1, Number(existing.sampleCount) || 1);
    const samples = existing.samples?.length ? existing.samples.map(v => [...v]) : [[...existing.print]];
    const anchor = samples[0];
    const newWeight = Math.min(2.0, Math.max(0.5, goodMs / 15000));
    const cappedOld = Math.min(oldCount, 8);
    const alpha = Math.min(0.28, newWeight / (cappedOld + newWeight));
    const candidateCentroid = blend(existing.print, print, alpha);
    const nextCentroid = similarity(candidateCentroid, anchor) >= Math.max(LOWEST, 0.55)
        ? candidateCentroid
        : existing.print;

    const maxSim = Math.max(...samples.map(vec => similarity(vec, print)));
    if (maxSim < PROTOTYPE_NOVELTY) {
        if (samples.length < MAX_PROTOTYPES) {
            samples.push(print);
        } else {
            // 保留 samples[0] 锚点，找最冗余（与其他原型最像）的非锚点槽位替换
            let replaceIdx = 1;
            let highestRedundancy = -1;
            for (let i = 1; i < samples.length; i++) {
                const maxOther = Math.max(...samples.filter((_, j) => j !== i).map(vec => similarity(samples[i], vec)));
                if (maxOther > highestRedundancy) {
                    highestRedundancy = maxOther;
                    replaceIdx = i;
                }
            }
            samples[replaceIdx] = print;
        }
    }

    const nextDb = Number.isFinite(db) && db > 0
        ? existing.db * (1 - alpha) + db * alpha
        : existing.db;
    const nextLike = Number.isFinite(like) && like > 0
        ? Math.max(LEARNED_LIKENESS, existing.likeness * 0.85 + like * 0.15)
        : existing.likeness;
    const nextCount = oldCount + 1;
    return {
        model: MODEL,
        print: JSON.stringify(nextCentroid),
        samples: JSON.stringify(samples),
        sample_count: nextCount,
        db: nextDb,
        likeness: nextLike,
        created_at: nowAt
    };
}

/** 几句话两两之间平均有多像。 */
function likeness(vectors) {
    const scores = vectors.flatMap((a, i) => vectors.slice(i + 1).map(b => similarity(a, b)));
    return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

/** 只留说话的部分（两边各多留 100 毫秒）：开头结尾的安静会拉低相似度。返回 { samples, ms, db }。 */
function speechOnly(pcm) {
    const frames = Math.floor(pcm.length / 2 / FRAME);
    const levels = [];
    for (let f = 0; f < frames; f++) {
        let sum = 0;
        let squares = 0;
        for (let i = 0; i < FRAME; i++) {
            const sample = pcm.readInt16LE((f * FRAME + i) * 2);
            sum += sample;
            squares += sample * sample;
        }
        levels.push(Math.sqrt(Math.max(0, squares / FRAME - (sum / FRAME) ** 2)));
    }
    const noise = [...levels].sort((a, b) => a - b)[Math.floor(frames / 10)] || 0;
    // 底噪上限：整段都在说话时，最安静的一成也是说话声
    const loud = levels.map(level => level >= Math.max(150, Math.min(noise, 400) * 2.5));
    const keep = [];
    let power = 0;
    let voiced = 0;
    for (let f = 0; f < frames && keep.length < MAX_MS / 20; f++) {
        if (loud[f]) { power += levels[f] ** 2; voiced++; }
        if (loud.slice(Math.max(0, f - 5), f + 6).includes(true)) keep.push(f);
    }
    const samples = new Float32Array(keep.length * FRAME);
    keep.forEach((f, n) => { for (let i = 0; i < FRAME; i++) samples[n * FRAME + i] = pcm.readInt16LE((f * FRAME + i) * 2) / 32768; });
    return { samples, ms: voiced * 20, db: voiced ? 10 * Math.log10(power / voiced) : 0 };
}

function modelEmbed(samples) {
    const engine = loadExtractor();
    if (!engine) return null;
    const stream = engine.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples });
    stream.inputFinished();
    return engine.isReady(stream) ? unit(Array.from(engine.compute(stream, false))) : [];
}

function cleanName(name) {
    return Array.from(String(name || '').replace(/[\p{C}\p{Z}]+/gu, ' ').trim()).slice(0, NAME_MAX).join('');
}

const samplePath = (id, source) => path.join(directory(), 'samples', `${id}-${source}.wav`);
async function saveSample(id, source, pcm) {
    await fsp.mkdir(path.dirname(samplePath(id, source)), { recursive: true, mode: 0o700 });
    await fsp.writeFile(samplePath(id, source), require('./device-voice').pcmToWav(pcm.subarray(0, MAX_MS * RATE / 1000 * 2)), { mode: 0o600 });
}
const dropSamples = id => Promise.all(['glasses', 'device'].map(source => fsp.rm(samplePath(id, source), { force: true })));

function createVoiceprints({ embed = modelEmbed, available = () => Boolean(loadExtractor()), now = Date.now } = {}) {
    let ready = null;
    const pending = new Map(); // 人 + 设备类型 → { clips, at }：录满几句才一起保存，之前仍用旧的

    const ensureReady = () => (ready ||= (async () => {
        await run(`CREATE TABLE IF NOT EXISTS voice_people (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            name TEXT NOT NULL,
            can_ask INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            named INTEGER NOT NULL DEFAULT 1
        )`);
        // named = 0：录音里自动记下的“陌生人 N”，还没起名
        if (!(await all('PRAGMA table_info(voice_people)')).some(column => column.name === 'named')) await run('ALTER TABLE voice_people ADD COLUMN named INTEGER NOT NULL DEFAULT 1');
        await run('CREATE TABLE IF NOT EXISTS voice_strangers (username TEXT PRIMARY KEY, last INTEGER NOT NULL)'); // 编号只增不减，删掉的不会被别人顶替
        await run(`CREATE TABLE IF NOT EXISTS voice_prints (
            person_id TEXT NOT NULL,
            source TEXT NOT NULL,
            model TEXT NOT NULL,
            print TEXT NOT NULL,
            db REAL NOT NULL,
            likeness REAL NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (person_id, source, model)
        )`);
        const printCols = await all('PRAGMA table_info(voice_prints)');
        if (!printCols.some(column => column.name === 'samples')) await run('ALTER TABLE voice_prints ADD COLUMN samples TEXT');
        if (!printCols.some(column => column.name === 'sample_count')) await run('ALTER TABLE voice_prints ADD COLUMN sample_count INTEGER NOT NULL DEFAULT 1');
        await migrateSingle();
    })().catch(error => { ready = null; throw error; }));

    /** 最早的版本每台设备只能录一个人（device_voiceprints）：转成名单里的“我”。可以重复执行。 */
    async function migrateSingle() {
        if (!await get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'device_voiceprints'")) return;
        for (const old of await all('SELECT * FROM device_voiceprints ORDER BY created_at')) {
            const key = await get('SELECT kind FROM device_keys WHERE id = ?', [old.device_id]).catch(() => null);
            const id = `me-${crypto.createHash('sha256').update(old.username).digest('hex').slice(0, 16)}`;
            await run("INSERT OR IGNORE INTO voice_people (id, username, name, can_ask, created_at) VALUES (?, ?, '我', 1, ?)", [id, old.username, old.created_at]);
            await savePrint(id, sourceOf(key), old);
        }
        await run('DROP TABLE device_voiceprints');
    }

    const savePrint = (personId, source, { model, print, samples = null, sample_count: sampleCount = 1, db, likeness: like, created_at: at }) => run(
        'INSERT OR REPLACE INTO voice_prints (person_id, source, model, print, samples, sample_count, db, likeness, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [personId, source, model, print, samples, Math.max(1, Number(sampleCount) || 1), db, like, at]);

    /** 名单，按添加的先后；prints 是能用于当前模型的声纹。strangers：连没起名的人一起。 */
    async function people(username, strangers = false) {
        await ensureReady();
        const rows = await all(`SELECT * FROM voice_people WHERE username = ? ${strangers ? '' : 'AND named = 1'} ORDER BY created_at, id`, [username]);
        const prints = await all('SELECT p.* FROM voice_prints p JOIN voice_people w ON w.id = p.person_id WHERE w.username = ? AND p.model = ?', [username, MODEL]);
        return rows.map(row => ({
            id: row.id, name: row.name, canAsk: Boolean(row.can_ask), named: Boolean(row.named),
            prints: prints.filter(item => item.person_id === row.id).map(item => {
                const vec = JSON.parse(item.print);
                return {
                    source: item.source,
                    print: vec,
                    samples: parseSamples(item.samples, vec),
                    sampleCount: Math.max(1, Number(item.sample_count) || 1),
                    db: item.db,
                    likeness: item.likeness
                };
            })
        }));
    }

    async function owned(username, id) {
        await ensureReady();
        const row = await get('SELECT * FROM voice_people WHERE id = ? AND username = ?', [String(id || ''), username]);
        if (!row) throw serviceError('VOICE_PERSON_UNKNOWN', '名单里没有这个人', 422);
        return row;
    }

    const printScore = (item, vector) => {
        const center = similarity(item.print, vector);
        if (!item.samples || item.samples.length <= 1) return center;
        const bestProto = Math.max(...item.samples.map(vec => similarity(vec, vector)));
        return Math.max(center, bestProto * 0.985);
    };
    const closest = (person, print) => Math.max(...person.prints.map(item => printScore(item, print)), -1);
    async function forget(id) {
        await run('DELETE FROM voice_prints WHERE person_id = ?', [id]);
        await run('DELETE FROM voice_people WHERE id = ?', [id]);
        await dropSamples(id);
    }

    const slot = (id, source) => `${id}|${source}`;
    function progress(id, source) {
        const entry = pending.get(slot(id, source));
        if (entry && now() - entry.at > PENDING_MS) pending.delete(slot(id, source));
        return pending.get(slot(id, source))?.clips || [];
    }

    async function uniqueName(username, name, exceptId = '') {
        const clean = cleanName(name);
        if (!clean) throw serviceError('VOICE_PERSON_NAME', '请填名字', 422);
        if (UNKNOWN.test(clean)) throw serviceError('VOICE_PERSON_NAME', '这个名字留给不认识的人用，请换一个', 422);
        if ((await people(username)).some(person => person.name === clean && person.id !== exceptId)) throw serviceError('VOICE_PERSON_NAME', '已经有同名的人', 422);
        return clean;
    }

    /** 这段声音和某个人的比较结果；source 相同的声纹优先，没有才用别的设备录的。 */
    function compare(person, source, speech, vector, level, anyVolume = false) {
        const same = person.prints.filter(item => item.source === source);
        const results = (same.length ? same : person.prints).map(item => {
            const db = Math.round(speech.db - item.db);
            const base = Math.max(LOWEST, item.likeness - (MARGINS[level] || MARGINS[2]) - (same.length ? 0 : OTHER_DEVICE_EASE));
            // 不同设备的音量没有可比性
            const limit = base - (speech.ms < SHORT_MS ? SHORT_EASE : 0) + (!anyVolume && same.length && db <= -QUIET_DB ? QUIET_EXTRA : 0);
            return { id: person.id, name: person.name, canAsk: person.canAsk, sameDevice: same.length > 0, score: printScore(item, vector), limit, db };
        });
        return results.sort((a, b) => b.score - b.limit - (a.score - a.limit))[0];
    }

    return {
        /** { available, need, people: [{ id, name, canAsk, recorded, clips }] }；recorded 指在这种设备上录过。 */
        async list(username, source) {
            return {
                available: available(), need: NEED_CLIPS,
                people: (await people(username)).map(person => ({
                    id: person.id, name: person.name, canAsk: person.canAsk,
                    recorded: person.prints.some(item => item.source === source), clips: progress(person.id, source).length
                }))
            };
        },
        /** 网页管理用：{ available, people: [{ id, name, canAsk, named, prints: [{ source, sample, sampleCount }] }] }，sample 表示有样音可听。 */
        async overview(username) {
            return {
                available: available(),
                people: (await people(username, true)).map(person => ({
                    id: person.id, name: person.name, canAsk: person.canAsk, named: person.named,
                    prints: person.prints.map(({ source, sampleCount }) => ({ source, sample: fs.existsSync(samplePath(person.id, source)), sampleCount }))
                }))
            };
        },
        /** 样音文件的路径；不是本人名单里的，或没有样音时返回 null。 */
        async sample(username, id, source) {
            const person = (await people(username, true)).find(item => item.id === id);
            const print = person?.prints.find(item => item.source === source);
            const target = print && samplePath(person.id, print.source);
            return target && fs.existsSync(target) ? target : null;
        },
        /**
         * 从录音里记住或强化一个人。clips 是这个人的几小段声音。返回 { learned, refined, sampleCount, name, message }。
         * - 名单里没有就新加一个；已有声纹且通过锚点一致性与防混淆校验时，融合增强中心向量并积累多场景子原型，让后续识别更准。
         * - dry：只看能不能记；auto：没起名的人自动记成“陌生人 N”；passive：长录音高置信度自动强化熟人声纹（要求更严）。
         */
        async learn({ username, name = '', source, clips, canAsk = false, dry = false, auto = false, passive = false }) {
            const no = message => ({ learned: false, refined: false, name, message });
            if (!available()) return no('电脑上还没装好声纹组件');
            const heard = clips.map(pcm => ({ pcm, speech: speechOnly(pcm) })).filter(item => item.speech.ms >= MIN_LEARN_MS)
                .map(item => ({ ...item, vector: embed(item.speech.samples) })).filter(item => item.vector?.length);
            const middle = heard.length ? average(heard.map(item => item.vector)) : [];
            const good = heard.filter(item => similarity(middle, item.vector) >= SAME_PERSON);
            const goodMs = good.reduce((sum, item) => sum + item.speech.ms, 0);
            const minClips = passive ? PASSIVE_NEED_CLIPS : NEED_CLIPS;
            const minMs = passive ? PASSIVE_LEARN_MS : LEARN_MS;
            if (good.length < minClips || goodMs < minMs) return no(`这个人说得太短，清楚的话不到 ${minMs / 1000} 秒`);
            if (good.length < heard.length * 0.7) return no('这些话里像是混了别人的声音');
            const print = average(good.map(item => item.vector));
            const everyone = await people(username, true);
            const person = auto ? undefined : everyone.find(item => item.named && item.name === name);
            const otherScores = everyone
                .filter(other => other !== person && (auto || other.named) && other.prints.length)
                .map(other => ({ other, score: closest(other, print) }))
                .sort((a, b) => b.score - a.score);
            const topOther = otherScores[0] || null;
            const alike = topOther && topOther.score >= (auto ? RECORDING_LOWEST : ALIKE) ? topOther.other : null;
            // 只看能不能记时还不知道要叫什么：像名单里的人，也可能就是要改成那个人
            if (dry) return { learned: false, refined: false, name, message: '', can: true };
            if (alike) return no(`这个声音和“${alike.name}”很像`);

            const existingSameSource = person?.prints.find(item => item.source === source);
            if (existingSameSource) {
                const anchor = existingSameSource.samples?.[0] || existingSameSource.print;
                const anchorSim = similarity(anchor, print);
                const minAnchor = passive ? PASSIVE_ANCHOR_MIN : Math.max(LOWEST, REFINE_ANCHOR_MIN);
                if (anchorSim < minAnchor) return no(`这个声音和已录的“${name}”不太像`);
                if (passive && topOther && anchorSim - topOther.score < PASSIVE_MARGIN) {
                    return no(`这段录音区分度不够，未自动强化`);
                }
                const dbAvg = good.reduce((sum, item) => sum + item.speech.db, 0) / good.length;
                const likeAvg = likeness(good.map(item => item.vector));
                const merged = mergePrint(existingSameSource, { print, db: dbAvg, like: likeAvg, goodMs, nowAt: now() });
                if (canAsk && !passive) await run('UPDATE voice_people SET can_ask = 1 WHERE id = ?', [person.id]);
                await savePrint(person.id, source, merged);
                return {
                    learned: true,
                    refined: true,
                    sampleCount: merged.sample_count,
                    name,
                    message: passive ? '' : `已用这段录音强化了“${name}”的声纹（共 ${merged.sample_count} 组样本），以后识别会更准`
                };
            }

            if (passive) return no('未找到同设备已有声纹');
            if (person?.prints.length && closest(person, print) < LOWEST) return no(`这个声音和已录的“${name}”不太像`);
            if (!auto && !person && everyone.filter(item => item.named).length >= MAX_PEOPLE) return no(`声纹名单最多 ${MAX_PEOPLE} 个人`);
            const id = person?.id || crypto.randomUUID();
            if (auto) {
                await run('INSERT INTO voice_strangers (username, last) VALUES (?, 1) ON CONFLICT(username) DO UPDATE SET last = last + 1', [username]);
                name = `陌生人 ${(await get('SELECT last FROM voice_strangers WHERE username = ?', [username])).last}`;
                for (const old of everyone.filter(item => !item.named).slice(0, -(MAX_STRANGERS - 1))) await forget(old.id);
            }
            if (!person) await run('INSERT INTO voice_people (id, username, name, can_ask, created_at, named) VALUES (?, ?, ?, ?, ?, ?)', [id, username, name, canAsk && !auto ? 1 : 0, now(), auto ? 0 : 1]);
            else if (canAsk) await run('UPDATE voice_people SET can_ask = 1 WHERE id = ?', [id]);
            await savePrint(id, source, {
                model: MODEL, print: JSON.stringify(print), samples: JSON.stringify([print]), sample_count: 1,
                db: good.reduce((sum, item) => sum + item.speech.db, 0) / good.length,
                // 聊天时每句都短，互相比出来的相似度偏低，会让以后认人变得太松
                likeness: Math.max(LEARNED_LIKENESS, likeness(good.map(item => item.vector))), created_at: now()
            });
            const best = good.reduce((a, b) => b.speech.ms > a.speech.ms ? b : a);
            await saveSample(id, source, best.pcm).catch(error => console.warn('[device] voice sample not saved:', error.message));
            return { learned: true, refined: false, sampleCount: 1, name, message: auto ? '' : `记住了“${name}”的声音，以后会自动认出` };
        },
        /** 自动记下的“陌生人 N”还在不在。 */
        async stranger(username, name) {
            return (await people(username, true)).find(item => !item.named && item.name === name) || null;
        },
        /**
         * 给“陌生人 N”起名：变成名单里的人；名单里已有这个名字就把声纹并过去或融合强化同设备声纹。keep = false 时不要这份声纹。
         * 返回 { learned, refined, message }。
         */
        async nameStranger({ username, name, to, canAsk = false, keep = true }) {
            const person = await this.stranger(username, name);
            if (!person) return null;
            const clean = cleanName(to);
            const everyone = await people(username);
            const target = everyone.find(item => item.name === clean);
            if (keep && !target && everyone.length < MAX_PEOPLE) {
                await run('UPDATE voice_people SET name = ?, named = 1, can_ask = ?, created_at = ? WHERE id = ?', [clean, canAsk ? 1 : 0, now(), person.id]);
                return { learned: true, refined: false, message: `记住了“${clean}”的声音，以后会自动认出` };
            }
            let message = keep && !target ? `声纹名单最多 ${MAX_PEOPLE} 个人，没有记住声音` : '';
            let learned = false;
            let refined = false;
            let latestCount = 1;
            if (keep && target) {
                const fits = !target.prints.length || Math.max(...person.prints.map(item => closest(target, item.print))) >= LOWEST;
                if (!fits) message = `这个声音和已录的“${clean}”不太像，没有并进声纹`;
                else {
                    for (const item of person.prints) {
                        const existing = target.prints.find(other => other.source === item.source);
                        if (!existing) {
                            await run('UPDATE voice_prints SET person_id = ? WHERE person_id = ? AND source = ?', [target.id, person.id, item.source]);
                            await fsp.rename(samplePath(person.id, item.source), samplePath(target.id, item.source)).catch(() => {});
                            learned = true;
                        } else {
                            const anchor = existing.samples?.[0] || existing.print;
                            if (similarity(anchor, item.print) >= Math.max(LOWEST, REFINE_ANCHOR_MIN)) {
                                const merged = mergePrint(existing, {
                                    print: item.print,
                                    db: item.db,
                                    like: item.likeness,
                                    goodMs: LEARN_MS,
                                    nowAt: now()
                                });
                                await savePrint(target.id, item.source, merged);
                                learned = true;
                                refined = true;
                                latestCount = merged.sample_count;
                            } else {
                                message = `这个声音和已录的“${clean}”不太像，没有并进声纹`;
                            }
                        }
                    }
                    if (canAsk) await run('UPDATE voice_people SET can_ask = 1 WHERE id = ?', [target.id]);
                    if (refined) {
                        message = `已将这段声音融合强化到“${clean}”的声纹（共 ${latestCount} 组样本），以后识别会更准`;
                    } else if (learned) {
                        message = `“${clean}”的声纹补上了`;
                    }
                }
            }
            await forget(person.id);
            return { learned, refined, message };
        },
        /** 加一个人，返回 ID。名单里的第一个人是账号本人，可以提问；之后加的默认不能。 */
        async addPerson(username, name) {
            const count = (await people(username)).length;
            if (count >= MAX_PEOPLE) throw serviceError('VOICE_PEOPLE_LIMIT', `最多 ${MAX_PEOPLE} 个人`, 422);
            const clean = await uniqueName(username, name);
            const id = crypto.randomUUID();
            await run('INSERT INTO voice_people (id, username, name, can_ask, created_at) VALUES (?, ?, ?, ?, ?)', [id, username, clean, count ? 0 : 1, now()]);
            return id;
        },
        async rename(username, id, name) {
            await owned(username, id);
            await run('UPDATE voice_people SET name = ? WHERE id = ?', [await uniqueName(username, name, id), id]);
        },
        async setCanAsk(username, id, canAsk) {
            if (!(await owned(username, id)).named) throw serviceError('VOICE_PERSON_NAME', '请先起名字', 422);
            await run('UPDATE voice_people SET can_ask = ? WHERE id = ?', [canAsk ? 1 : 0, id]);
        },
        async removePerson(username, id) {
            await owned(username, id);
            for (const key of [...pending.keys()]) if (key.startsWith(`${id}|`)) pending.delete(key);
            await forget(id);
        },
        /** 录入一句；restart 从第一句重新录。录满后保存并替换旧的，返回提示（可为空）。 */
        async addClip({ username, personId, source, pcm, restart = false }) {
            const person = await owned(username, personId);
            if (!available()) throw serviceError('VOICEPRINT_UNAVAILABLE', '电脑上还没装好声纹组件', 503);
            if (restart) pending.delete(slot(person.id, source));
            const clips = progress(person.id, source);
            const speech = speechOnly(pcm);
            if (speech.ms < MIN_ENROLL_MS) throw serviceError('VOICEPRINT_SHORT', '说得太短，请把整句念完', 422);
            const vector = embed(speech.samples);
            if (!vector?.length) throw serviceError('VOICEPRINT_SHORT', '没听清，请再念一次', 422);
            if (clips.length && similarity(average(clips.map(clip => clip.vector)), vector) < SAME_PERSON) {
                throw serviceError('VOICEPRINT_MISMATCH', '和前面几句不像同一个人，请在安静的地方再念一次', 422);
            }
            const next = [...clips, { vector, db: speech.db }];
            if (next.length < NEED_CLIPS) {
                pending.set(slot(person.id, source), { clips: next, at: now() });
                return '';
            }
            const print = average(next.map(clip => clip.vector));
            await savePrint(person.id, source, {
                model: MODEL, print: JSON.stringify(print), samples: JSON.stringify([print]), sample_count: 1,
                db: next.reduce((sum, clip) => sum + clip.db, 0) / next.length,
                likeness: likeness(next.map(clip => clip.vector)), created_at: now()
            });
            await saveSample(person.id, source, pcm).catch(error => console.warn('[device] voice sample not saved:', error.message));
            pending.delete(slot(person.id, source));
            const alike = (await people(username)).find(other => other.id !== person.id && closest(other, print) >= ALIKE);
            return alike ? `录好了，但和“${alike.name}”的声音很像，可能会认错。` : '';
        },
        /**
         * 认出是谁：{ ready, person: { id, name, canAsk } | null, unsure, score, limit, db }。
         * ready=false：名单里没人录过，或组件没装好。unsure：像两个人以上，分不清，此时 person 为 null。
         */
        async identify({ username, source, pcm, level = 2 }) {
            const known = available() ? (await people(username)).filter(person => person.prints.length) : [];
            if (!known.length) return { ready: false, person: null, unsure: false };
            const speech = speechOnly(pcm);
            const vector = speech.ms >= MIN_CHECK_MS ? embed(speech.samples) : [];
            if (!vector?.length) return { ready: true, person: null, unsure: false, score: 0, limit: 1, db: 0 };
            const [first, second] = known.map(person => compare(person, source, speech, vector, level)).sort((a, b) => b.score - a.score);
            const { score, limit, db } = first;
            const match = score >= limit;
            const unsure = match && Boolean(second) && score - second.score < CLOSE;
            return { ready: true, person: match && !unsure ? { id: first.id, name: first.name, canAsk: first.canAsk } : null, unsure, score, limit, db };
        },
        /**
         * 录音里分出来的几个人各是谁：speakers 每项是这个人几段话的声纹特征，返回同样顺序的名字，认不出或分不清为 ''。
         * 一段录音里说得多，分数比单句高，要求也更高；录音远近不一，不看音量。一个名字只给最像的那个声音，
         * 另一个声音和它也足够像时才共用（分段时常把一个人拆成两个）。
         */
        async matchSpeakers({ username, source, speakers }) {
            const known = (await people(username, true)).filter(person => person.prints.length);
            const voices = speakers.map(vectors => vectors.length ? average(vectors.map(unit)) : null);
            const names = voices.map(() => '');
            const best = voices.map(vector => {
                if (!vector || !known.length) return null;
                // 先看名单里的人，都不像再看没起名的
                for (const named of [true, false]) {
                    const [first, second] = known.filter(person => person.named === named).map(person => compare(person, source, { ms: MAX_MS, db: 0 }, vector, 2, true)).sort((a, b) => b.score - a.score);
                    if (!first || first.score < Math.max(first.limit, first.sameDevice ? RECORDING_LOWEST : RECORDING_LOWEST - OTHER_DEVICE_EASE)) continue;
                    return second && first.score - second.score < CLOSE ? null : first;
                }
                return null;
            });
            for (const person of known) {
                const mine = best.flatMap((item, i) => item?.id === person.id ? [i] : []).sort((a, b) => best[b].score - best[a].score);
                for (const i of mine) if (similarity(voices[i], voices[mine[0]]) >= ALIKE) names[i] = person.name;
                if (mine.length && !person.named) await run('UPDATE voice_people SET created_at = ? WHERE id = ?', [now(), person.id]); // 最近出现过，晚点再删
            }
            return names;
        },
        /** 删除账号时一起删掉它的名单。 */
        async removeForUser(username) {
            for (const person of await people(username, true)) await dropSamples(person.id);
            await run('DELETE FROM voice_strangers WHERE username = ?', [username]);
            await run('DELETE FROM voice_prints WHERE person_id IN (SELECT id FROM voice_people WHERE username = ?)', [username]);
            await run('DELETE FROM voice_people WHERE username = ?', [username]);
        }
    };
}

/** 声纹按麦克风类型分开存：眼镜一份，手持设备一份。 */
const sourceOf = device => device?.kind === 'glasses' ? 'glasses' : 'device';

module.exports = { ...createVoiceprints(), createVoiceprints, sourceOf, speechOnly, cleanName, directory, UNKNOWN, MODEL, NEED_CLIPS, MAX_PEOPLE };
