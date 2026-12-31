'use strict';
// 主动提醒：把报表里值得说的几件事合成一条短消息，并按每个人的反应决定何时再说。
// 规则：每人每天最多一条；没有新变化不重复；常被忽略就隔更久；点开过的主题排前面。
// 文案由规则生成、几种说法轮换：试过让模型润色，它会把“掉出达标”写成“没达标”，数字对但意思错。
const crypto = require('node:crypto');
const { run, all, getDbPath } = require('./app-db');
const report = require('./ai-report-analysis-service');
const recentNav = require('./recent-nav-repository');

const DAY_MS = 86400000;
const MAX_POINTS = 3;
const STALE_DAYS = 35;           // 报表按月出，超过这么久就提醒该更新了
const TASK_FRESH_DAYS = 7;       // 更旧的快照里，单子多半已经处理过，不能再说“快到期”
const REPEAT_DAYS = 7;           // 内容没变时至少隔这么久
const HISTORY_DAYS = 60;
const INTERVAL_DAYS = [1, 2, 3, 7, 14, 30];
const EVENTS = new Set(['shown', 'opened', 'ignored', 'closed', 'less']);
const STEP_CHANGE = { opened: -2, ignored: 0.5, closed: 1, less: 2 };
const INTEREST = { opened: 1, ignored: -0.3, closed: -0.5, less: -1 };

const ready = new Map();
function ensureReady() {
    const key = getDbPath();
    if (!ready.has(key)) {
        ready.set(key, run(`CREATE TABLE IF NOT EXISTS proactive_digest_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            event TEXT NOT NULL,
            digest_id TEXT NOT NULL,
            topics TEXT NOT NULL DEFAULT '[]',
            local_date TEXT NOT NULL,
            local_hour INTEGER NOT NULL
        )`).then(() => run(`CREATE INDEX IF NOT EXISTS idx_proactive_digest_user
            ON proactive_digest_events(username, id)`)).catch(error => { ready.delete(key); throw error; }));
    }
    return ready.get(key);
}

const dayNumber = date => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

/** 浏览器所在地的日期和小时；没有或不合理时用服务器的。 */
function localClock({ date, hour } = {}, now = Date.now()) {
    const server = new Date(now);
    const fallback = `${server.getFullYear()}-${String(server.getMonth() + 1).padStart(2, '0')}-${String(server.getDate()).padStart(2, '0')}`;
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) && Math.abs(dayNumber(date) - dayNumber(fallback)) <= 1;
    const wanted = hour === '' || hour == null ? NaN : Number(hour);
    return {
        date: valid ? date : fallback,
        hour: Number.isInteger(wanted) && wanted >= 0 && wanted <= 23 ? wanted : server.getHours()
    };
}

/** 从过往反应里看出：多久说一次、几点说、对什么感兴趣。 */
function readHabits(events) {
    let step = 0;
    const interest = new Map();
    const openedHours = [];
    for (const item of events) {
        step = Math.max(0, Math.min(INTERVAL_DAYS.length - 1, step + (STEP_CHANGE[item.event] || 0)));
        if (item.event === 'opened') openedHours.push(item.hour);
        for (const topic of item.topics) {
            interest.set(topic, (interest.get(topic) || 0) + (INTEREST[item.event] || 0));
        }
    }
    openedHours.sort((a, b) => a - b);
    return {
        intervalDays: INTERVAL_DAYS[Math.floor(step)],
        interest,
        openedHours,
        // 看过三次以上，就知道这个人一般几点有空看
        usualHour: openedHours.length >= 3 ? openedHours[Math.floor((openedHours.length - 1) / 2)] : null
    };
}

/** 时间上是否合适。urgent 只用来跳过间隔，不跳过“每天一条”和休息时间。 */
function timing(events, habits, clock) {
    const shown = events.filter(item => item.event === 'shown');
    const today = dayNumber(clock.date);
    if (shown.some(item => dayNumber(item.date) >= today)) return 'already-today';
    const usuallyAwake = habits.openedHours.filter(hour => hour === clock.hour).length >= 2;
    if ((clock.hour < 8 || clock.hour >= 22) && !usuallyAwake) return 'quiet-hours';
    if (habits.usualHour !== null && !usuallyAwake && clock.hour < habits.usualHour) return 'before-usual-hour';
    const last = shown[shown.length - 1];
    return last && today - dayNumber(last.date) < habits.intervalDays ? 'spacing' : '';
}

const numberOf = value => {
    const match = String(value ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : null;
};
const lowerIsBetter = target => /^\s*(?:≤|<|＜|<=)/.test(String(target || ''));
const targetText = target => String(target || '').replace(/^[\s≥≤<>=＜＞]+/, '').trim();
const personName = owner => String(owner || '').replace(/\s*\b[a-z]?\d{6,}\b\s*$/i, '').trim();

function metricPoints(rows) {
    const byMetric = new Map();
    for (const row of rows) {
        if (!row.failing) continue;
        const actual = numberOf(row.actual);
        const target = numberOf(row.target);
        const previous = numberOf(row.previousActual);
        const lower = lowerIsBetter(row.target);
        const moved = actual === null || previous === null ? 0 : (lower ? previous - actual : actual - previous);
        const state = row.previousFailing === false ? 'dropped' : moved < 0 ? 'worse' : 'behind';
        const distance = actual === null || target === null ? 0
            : Math.min(1, Math.abs(target - actual) / Math.max(1, Math.abs(target)));
        const point = {
            kind: 'metric', topic: row.metric, state, group: row.group, lower,
            actual: String(row.actual ?? ''), target: targetText(row.target), previous: String(row.previousActual ?? ''),
            score: { dropped: 30, worse: 20, behind: 8 }[state]
                + Math.min(5, Number(row.weight) || 0) * 0.5 + distance * 6 - (row.manual ? 6 : 0)
        };
        const entry = byMetric.get(row.metric);
        if (!entry) byMetric.set(row.metric, { ...point, groups: 1 });
        else byMetric.set(row.metric, { ...(point.score > entry.score ? point : entry), groups: entry.groups + 1 });
    }
    return [...byMetric.values()];
}

function taskPoint(followups) {
    const soon = (followups?.items || []).filter(item => item.status === 'upcoming' && item.daysUntilDue <= 7);
    if (!soon.length) return null;
    const nearest = Math.max(0, Math.min(...soon.map(item => item.daysUntilDue)));
    // 只数最急的那一档，免得“7 天内”把马上到期的淹没
    const within = nearest <= 1 ? 1 : nearest <= 3 ? 3 : 7;
    const due = soon.filter(item => item.daysUntilDue <= within);
    const people = [...new Set(due.map(item => personName(item.owner)).filter(Boolean))];
    return {
        kind: 'tasks', topic: '临期任务', count: due.length, within, people,
        urgent: within === 1,
        dueKey: due.map(item => `${item.id || item.owner || ''}@${item.dueDate}`).sort().join('|'),
        score: { 1: 45, 3: 28, 7: 14 }[within] + Math.min(5, due.length)
    };
}

function pointText(point, en) {
    if (point.kind === 'tasks') {
        const who = point.people.length ? (en
            ? ` (${point.people[0]}${point.people.length > 1 ? ` +${point.people.length - 1}` : ''})`
            : `（${point.people[0]}${point.people.length > 1 ? `等 ${point.people.length} 人` : ''}）`) : '';
        if (en) return `${point.count} task${point.count > 1 ? 's' : ''} due ${point.within === 1 ? 'within a day' : `in ${point.within} days`}${who}`;
        return `${point.count} 单${point.within === 1 ? '一天内' : ` ${point.within} 天内`}到期${who}`;
    }
    const where = en
        ? ` (${point.group}${point.groups > 1 ? ` +${point.groups - 1}` : ''})`
        : `（${point.group}${point.groups > 1 ? `等 ${point.groups} 个` : ''}）`;
    const moved = point.state !== 'behind' && point.previous;
    if (en) {
        const goal = point.target ? `, target ${point.lower ? 'max ' : ''}${point.target}` : '';
        return `${point.topic}: ${moved ? `${point.previous} → ` : ''}${point.actual}${goal}${where}`;
    }
    if (moved) {
        return `${point.topic} ${point.previous} → ${point.actual}，${point.lower ? '上限' : '目标'} ${point.target}${where}`;
    }
    return `${point.topic} ${point.lower ? '还有' : '才'} ${point.actual}，${point.lower ? '上限' : '目标'} ${point.target}${where}`;
}

const dayText = (iso, en) => {
    const [, month, day] = String(iso).match(/^\d{4}-(\d{2})-(\d{2})/) || [];
    if (!month) return '';
    return en ? `${Number(month)}/${Number(day)}` : `${Number(month)} 月 ${Number(day)} 日`;
};

function openingLine(facts, en) {
    const { ageDays, day, stale, dropped, recovered, tasks, month, turn } = facts;
    const pick = (...options) => options[turn % options.length];
    if (stale) {
        return en ? pick(`The latest report is from ${day}, ${ageDays} days ago. I'll compare again once a new one is in.`,
            `No new report since ${day}. These were still open back then.`)
            : pick(`报表还停在 ${day}，${ageDays} 天没更新了。导入新的之后，我再帮你看变化。`,
                `${day}之后还没有新报表，当时的差距先放这儿。`);
    }
    const back = recovered.length;
    const good = !back ? '' : en ? ` ${back} came back on target.` : pick(`好在有 ${back} 项追回来了。`, `也有好消息，${back} 项追回来了。`);
    if (tasks?.urgent) {
        return en ? `${tasks.count} due within a day, worth a look first.` : pick(`有 ${tasks.count} 单一天内就到期，先看这个。`, `${tasks.count} 单马上到期，别让它超了。`);
    }
    if (dropped) {
        return en ? `${dropped} metric${dropped > 1 ? 's' : ''} just slipped off target.${good}`
            : pick(`这版有 ${dropped} 项刚掉出达标。${good}`, `跟上一版比，${dropped} 项从达标掉下来了。${good}`);
    }
    if (tasks) return en ? `${tasks.count} task${tasks.count > 1 ? 's' : ''} coming due.${good}` : `有 ${tasks.count} 单快到期了，别漏了。${good}`;
    return en ? `Nothing new slipped in the month ${month} report, but these are still behind.${good}`
        : pick(`${month} 月没有新掉队的，这几项还差一截。${good}`, `没有新问题，还是这几项要追一追。${good}`);
}

/** 纯函数：由报表事实和习惯拼出一条提醒；没什么可说时返回 null。 */
function buildDigest({ metrics, followups, habits, now = Date.now(), language = 'zh', taskFirst = false }) {
    if (!metrics?.available) return null;
    const en = String(language).toLowerCase().startsWith('en');
    const created = Date.parse(String(metrics.snapshot.createdAt || '').replace(' ', 'T') + 'Z');
    const ageDays = Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / DAY_MS)) : 0;
    const stale = ageDays > STALE_DAYS;
    const tasks = ageDays <= TASK_FRESH_DAYS ? taskPoint(followups) : null;
    const candidates = metricPoints(metrics.rows);
    if (tasks) candidates.push({ ...tasks, score: tasks.score + (taskFirst ? 4 : 0) });
    if (!candidates.length) return null;
    const interestOf = topic => Math.max(-10, Math.min(10, (habits?.interest.get(topic) || 0) * 4));
    const points = candidates
        .map(point => ({ ...point, score: point.score + interestOf(point.topic) }))
        .sort((a, b) => b.score - a.score || a.topic.localeCompare(b.topic, 'zh-CN'))
        .slice(0, stale ? 2 : MAX_POINTS);
    const facts = {
        month: metrics.snapshot.month, day: dayText(metrics.snapshot.createdAt, en), ageDays, stale, tasks, turn: Math.floor(now / DAY_MS),
        dropped: candidates.filter(point => point.state === 'dropped').length,
        recovered: [...new Set(metrics.rows.filter(row => !row.failing && row.previousFailing).map(row => row.metric))]
            .filter(metric => !metrics.rows.some(row => row.metric === metric && row.failing))
    };
    // 是否“同一件事”只看事实，不看排序：有人点开过某项后顺序会变，但那不算新消息
    const identity = stale ? `stale:${metrics.snapshot.snapshotId}` : `${metrics.snapshot.snapshotId}:${tasks?.dueKey || ''}`;
    return {
        id: crypto.createHash('sha1').update(identity).digest('hex').slice(0, 16),
        urgent: Boolean(tasks?.urgent),
        month: metrics.snapshot.month,
        headline: openingLine(facts, en),
        ...(tasks && followups.snapshot?.rowId && {
            taskRef: `[expedite:${followups.snapshot.rowId}:${now}:${tasks.within}]`
        }),
        points: points.map(point => ({ topic: point.topic, text: pointText(point, en) }))
    };
}

async function loadEvents(username, clock) {
    await ensureReady();
    const since = new Date((dayNumber(clock.date) - HISTORY_DAYS) * DAY_MS).toISOString().slice(0, 10);
    const rows = await all(`SELECT event, digest_id, topics, local_date, local_hour FROM proactive_digest_events
        WHERE username = ? AND local_date >= ? ORDER BY id`, [username, since]);
    return rows.map(row => ({
        event: row.event, digestId: row.digest_id, topics: JSON.parse(row.topics), date: row.local_date, hour: row.local_hour
    }));
}

/** 现在该说什么；不该说时 digest 为 null，reason 说明原因。 */
async function next({ username, date, hour, language = 'zh', now = Date.now() }) {
    const clock = localClock({ date, hour }, now);
    const events = await loadEvents(username, clock);
    const habits = readHabits(events);
    const wait = timing(events, habits, clock);
    if (wait && wait !== 'spacing') return { digest: null, reason: wait };
    const [metrics, followups, recent] = await Promise.all([
        report.getMetricChanges(),
        report.getLatestSnapshotFollowups({ now }),
        recentNav.listRecent(username).catch(() => [])
    ]);
    const taskFirst = recent.slice(0, 5).some(id => id === 'expedite' || id === 'sla');
    const digest = buildDigest({ metrics, followups, habits, now, language, taskFirst });
    if (!digest) return { digest: null, reason: 'nothing-new' };
    const said = events.filter(item => item.event === 'shown' && item.digestId === digest.id).pop();
    if (said && dayNumber(clock.date) - dayNumber(said.date) < REPEAT_DAYS) return { digest: null, reason: 'nothing-new' };
    if (wait && !digest.urgent) return { digest: null, reason: wait };
    return { digest, reason: '' };
}

/** 记下反应。shown 在真正弹出前调用：同一天别的页面已经弹过就返回 accepted:false。 */
async function record({ username, event, digestId, topics = [], date, hour, now = Date.now() }) {
    if (!EVENTS.has(event) || !/^[a-f0-9]{16}$/.test(String(digestId || ''))) {
        throw Object.assign(new Error('提醒反馈无效'), { status: 400 });
    }
    await ensureReady();
    const clock = localClock({ date, hour }, now);
    const cleanTopics = (Array.isArray(topics) ? topics : []).filter(topic => typeof topic === 'string' && topic)
        .slice(0, MAX_POINTS).map(topic => topic.slice(0, 120));
    const values = [username, event, digestId, JSON.stringify(cleanTopics), clock.date, clock.hour];
    const guard = event === 'shown' ? ` WHERE NOT EXISTS (SELECT 1 FROM proactive_digest_events
        WHERE username = ? AND event = 'shown' AND local_date = ?)` : '';
    const saved = await run(`INSERT INTO proactive_digest_events (username, event, digest_id, topics, local_date, local_hour)
        SELECT ?, ?, ?, ?, ?, ?${guard}`, event === 'shown' ? [...values, username, clock.date] : values);
    const events = await loadEvents(username, clock);
    await run('DELETE FROM proactive_digest_events WHERE username = ? AND local_date < ?',
        [username, new Date((dayNumber(clock.date) - HISTORY_DAYS) * DAY_MS).toISOString().slice(0, 10)]);
    return { accepted: saved.changes > 0, nextInDays: readHabits(events).intervalDays };
}

module.exports = { next, record, buildDigest, readHabits, timing, localClock };
