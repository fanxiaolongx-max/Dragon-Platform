'use strict';
// 网页的电视小窗和卡片互通：卡片正在看哪个台，网页让卡片换台、调音量、关电视。
// 服务器连不到卡片：卡片在看电视时，指令夹在画面流里（C 帧）马上送到；没在看时，卡片每隔几秒来问一次，顺便带走。
// 都只在内存里。固件 1.30.0 起才认得，旧的照样能跟着看，只是不能遥控。协议见 docs/device-voice.md。
const ONLINE_MS = 45 * 1000;         // 这么久内有过来往算在线
const GAP_MS = 8 * 1000;             // 换台、断线重连时会空一会儿，这么久内还算在看
const WAIT_MS = 30 * 1000;           // 指令这么久没被取走、或者取走了没照做，就作废

const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

function createTvRemote({ now = Date.now } = {}) {
    const cards = new Map();         // 设备 → { seen, can, channel, left, send, text, asked, at }
    const stations = new Map();
    const of = device => { if (!cards.has(device)) cards.set(device, { seen: 0, can: false, channel: '', left: 0, send: null, text: '', asked: '', off: false, at: 0 }); return cards.get(device); };
    const watching = card => (card.channel && (!card.left || now() - card.left < GAP_MS) ? card.channel : '');
    const waiting = card => Boolean(card.at) && now() - card.at < WAIT_MS;

    /** 卡片开始放一个台。send = 往画面流里送指令，旧固件没有。返回“不放了”。 */
    function sit(device, channel, send = null) {
        const card = of(device);
        Object.assign(card, { seen: now(), channel, left: 0, send, off: false });
        if (send) card.can = true;
        if (card.asked === channel) card.asked = card.text = '';
        if (send && card.text && waiting(card)) { send(card.text).catch(() => {}); card.text = ''; }   // 正换着台时来的指令
        return () => {
            if (card.send !== send || card.channel !== channel) return;      // 已经换到下一个台了
            Object.assign(card, { seen: now(), left: now(), send: null }, card.off && { channel: '', off: false });   // 让它关的，马上就算关了
        };
    }
    /** 卡片来问有没有指令。能遥控的才给；给过就算送到。 */
    function poll(device, can) {
        const card = of(device);
        Object.assign(card, { seen: now(), can });
        const text = can && waiting(card) ? card.text : '';
        if (text) card.text = '';
        return text;
    }
    /** what：tv（换到 id）、vol（by = 1 或 -1）、off。 */
    async function command(device, { what, id, by }) {
        const card = of(device), on = watching(card);
        if (!on && now() - card.seen > ONLINE_MS) throw failure(409, 'TV_CARD_OFFLINE', '卡片没开机，或者没连上网');
        if (!card.can) throw failure(409, 'TV_CARD_OLD', '卡片要先更新到 1.30.0 才能遥控');
        if (what !== 'tv' && !on) throw failure(409, 'TV_CARD_IDLE', '卡片现在没在看电视');
        const text = what === 'tv' ? `tv ${id}` : what === 'off' ? 'off' : `vol ${by > 0 ? '+' : '-'}`;
        if (what !== 'vol') Object.assign(card, { text: '', asked: what === 'tv' && id !== on ? id : '', off: what === 'off', at: now() });
        if (card.send) await card.send(text);
        else if (what !== 'vol') card.text = text;                           // 没在放，或正在换台：等它来问
    }
    /** 给网页看。pending = 已经让它换、还没换过去的台。 */
    function state(device) {
        const card = of(device), on = watching(card);
        return { online: Boolean(on) || now() - card.seen < ONLINE_MS, can: card.can, watching: on, pending: waiting(card) ? card.asked : '' };
    }
    function listen(device, id) {
        const playback = { id };
        stations.set(device, playback);
        return () => { if (stations.get(device) === playback) stations.delete(device); };
    }
    const listening = device => stations.get(device)?.id || '';
    return { sit, poll, command, state, listen, listening };
}

module.exports = { createTvRemote, shared: createTvRemote() };
