'use strict';
// 对设备说“十分钟后提醒我关火”“明早八点叫我起床”：听得出时间就直接定一个定时任务，不经过 AI。
// 到点由 dragon-claw-schedules 执行，设备上响铃（夜里也响）。听不出时间返回 null，照常对话。
const parser = require('./dragon-claw-schedule-parser');

const FILLER = /^(?:[嗯啊呃哦哎那就请，,。.、\s]|麻烦你?|帮我|给我|你|记得|到时候|在(?=\d|[一二两三四五六七八九十早上下中明今后]))+/;
const VERB = '(?:提醒|叫|喊|通知)(?:一下|一声)?我(?:一下|一声)?';
const CN_NUMBER = '[零〇一二两三四五六七八九十]+';
const DAWN = 6;   // 没说上午下午时，不会是指半夜这几个小时

/** “周五”“下周一” → “1月2日”；没说“下”时是今天起最近的那一天。 */
function weekdayDate(now, next, name) {
    const wanted = '一二三四五六日'.indexOf(name.replace('天', '日'));
    const today = (now.getDay() + 6) % 7;
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (next ? 7 + wanted - today : (wanted - today + 7) % 7));
    return `${at.getMonth() + 1}月${at.getDate()}日`;
}

/** 只说“八点”：选接下来最近的、不在半夜的那个。day 是前面说的哪一天，空 = 没说。 */
function halfOfDay(hour, day, now) {
    if (!(hour >= 1 && hour < 12)) return '';
    const soon = [hour, hour + 12].filter(value => value > now.getHours() && value >= DAWN);
    if (/^今/.test(day)) return soon[0] > 12 || !soon.length ? '下午' : '上午';
    if (!day && soon.length) return soon[0] > 12 ? '下午' : '上午';
    return hour < DAWN ? '下午' : '上午';
}

/** 口语时间 → 解析器认识的写法：“八点钟”“八点十五分”“三点一刻”“一个半小时后”“周五下午三点”。 */
function spokenTime(text, now) {
    return text
        .replace(/一刻钟/g, '15分钟').replace(/三刻钟/g, '45分钟')
        .replace(/^(?:这|本|(下))?个?(?:周|星期|礼拜)([一二三四五六日天])/, (match, next, name) => weekdayDate(now, next, name))
        .replace(/(晚上|今晚|明晚|每晚)的?(?:十二|12)点(?![\d半])/, (match, word) => `${{ 晚上: '', 今晚: '今天', 明晚: '明天', 每晚: '每天' }[word]}23:59`)
        .replace(/点钟/g, '点').replace(/点一刻/g, '点15').replace(/点三刻/g, '点45')
        .replace(new RegExp(`点(${CN_NUMBER})分?`, 'g'), (match, minutes) => { const value = parser.toNumber(minutes); return value < 60 ? `点${String(value).padStart(2, '0')}` : match; })
        .replace(new RegExp(`(\\d+|${CN_NUMBER})个半(?:小时|钟头)`, 'g'), (match, hours) => `${parser.toNumber(hours) * 60 + 30}分钟`)
        .replace(/(今天|明天|后天|每天)(早晨|早上|上午|中午|下午|傍晚|晚上)的?/g, '$1$2').replace(/明天早上/g, '明早')
        .replace(new RegExp(`^(今天|今日|明天|明日|后天|每天|每日|每?个?工作日|每(?:周|星期)[一二三四五六日天]|\\d{1,2}月\\d{1,2}[日号])?(\\d{1,2}|${CN_NUMBER})(?=点|[:：]\\d{2})`),
            (match, day = '', hour) => `${day}${halfOfDay(parser.toNumber(hour), day, now)}${hour}`);
}

/** 取出 { when: 时间开头的文字, what: 要提醒的事（可空）}；不是定提醒的话返回 null。 */
function split(input) {
    const text = String(input || '').trim().replace(/[。.!！~～]+$/, '');
    if (text.length > 120 || /[吗么嘛？?]$/.test(text) || /取消|不要|不用|别再?(?:提醒|叫)|关掉|删掉/.test(text)) return null;
    const body = text.replace(FILLER, '');
    let match;
    // 设个明早八点的闹钟 / 定一个十分钟后的提醒，关火
    if ((match = /^(?:设置?|定|订|加|来)(?:一)?个(.+?)的?(?:闹钟|闹铃|提醒)[，,：:\s]*(.*)$/.exec(body))) return { when: match[1], what: match[2] };
    // 设个提醒，十分钟后关火
    if ((match = /^(?:设置?|定|订|加|来)(?:一)?个(?:闹钟|闹铃|提醒)[，,：:\s]*(.+)$/.exec(body))) return { when: match[1].replace(new RegExp(VERB), ''), what: '' };
    // 提醒我十分钟后关火 / 叫我明早八点起床
    if ((match = new RegExp(`^${VERB}[，,\\s]*(.+)$`).exec(body))) return { when: match[1].replace(FILLER, ''), what: '' };
    // 十分钟后提醒我关火 / 明早八点叫我起床
    if ((match = new RegExp(`^(.+?)[，,\\s]*(?:记得|再|就)?${VERB}[，,\\s]*(.*)$`).exec(body))) return { when: match[1], what: match[2] };
    return null;
}

/** 返回交给定时任务的 { text: 时间 + 事情, what }；认不出时间返回 null。 */
function understand(input, { now = new Date(), timezone } = {}) {
    const parts = split(input);
    if (!parts) return null;
    // 解析器要求时间后面有内容；用占位符找出时间到哪里结束。
    const mark = '〔到点〕';
    try {
        const when = spokenTime(parts.when, now);
        const parsed = parser.parse(`${when} ${mark}${parts.what}`, { now, timezone });
        const [middle, after] = parsed.instruction.split(mark);
        if (after === undefined) return null;
        // “我在十分钟后开会，提醒我带电脑”这种时间不在开头的，解析器已经报错；中间剩下的也是要提醒的事
        const what = `${middle}${after}`.replace(/^[的，,：:\s]*(?:要|该)?(?=\S)/, '').replace(/[，,\s]+$/, '').trim();
        return { text: `${when.slice(0, when.length - middle.trim().length).trim()} ${what || '时间到了'}`, what };
    } catch { return null; }
}

const two = value => String(value).padStart(2, '0');
function whenText(item, now) {
    if (item.kind === 'recurring') return item.description;
    const at = new Date(item.nextRunAt);
    const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
    return `${['今天', '明天', '后天'][days] || `${at.getMonth() + 1}月${at.getDate()}日`} ${two(at.getHours())}:${two(at.getMinutes())} `;
}

/** 是定提醒就建好并返回要说的话；不是返回 ''。 */
async function take({ text, user, now = new Date(), timezone = Intl.DateTimeFormat().resolvedOptions().timeZone }, { schedules = require('./dragon-claw-schedules') } = {}) {
    const found = understand(text, { now, timezone });
    if (!found) return '';
    try {
        const item = await schedules.create({ owner: user.username, role: user.role, text: found.text, timezone, origin: { channel: 'device' } });
        return `好，${whenText(item, now)}提醒你${/^[a-z0-9]/i.test(found.what) ? ' ' : ''}${found.what.replace(/我/g, '你')}。`;
    } catch (error) {
        if (error.code === 'SCHEDULE_PARSE_FAILED') return '';
        if (error.statusCode) return `没定成：${error.message}`;
        throw error;
    }
}

module.exports = { take, understand };
