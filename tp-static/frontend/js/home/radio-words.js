// 广播小窗的字幕、译文和摘要：隔两秒问一次服务器（models/device-radio-words.js），显示在收音机中间那块玻璃上，全文和摘要在侧面板里。
// 关着字幕、没在放、一小时没人碰小窗时都不问，服务器也就停下，不白花模型的钱。
(function () {
    'use strict';
    const ASK_MS = 2000, LIVE_MS = 900, REST_MS = 60 * 60 * 1000, TIP_MS = 15000, OLD_MS = 45000, KEEP = 160;

    /** glass 是玻璃上的字，box 是侧面板。ask(台, 第几句以后) 去取；late() 是小窗比直播晚多少毫秒；live() 现在该不该听。 */
    function create({ glass, box, L, esc, ask, late, live, changed }) {
        let id = '', run = '', after = 0, lines = [], digest = null, seen = 0, state = '', timer = 0, touched = Date.now(), closed = false, turn = 0, shown = 0, pace = ASK_MS;
        const waiting = new Set();
        glass.innerHTML = '<div class="rw-view"><div class="rw-line"><p class="rw-main"></p><p class="rw-from"></p></div></div><p class="rw-note" role="status"></p><button type="button" class="rw-tip" data-act="notes" hidden></button>';
        const view = glass.querySelector('.rw-view'), line = glass.querySelector('.rw-line'), note = glass.querySelector('.rw-note'), tip = glass.querySelector('.rw-tip');
        const NOTES = () => ({ on: L('正在听…', 'Listening…'), music: L('♪ 正在放音乐', '♪ Music playing'), busy: L('字幕暂时出不来，正在重试', 'Captions are unavailable, retrying'), model: L('先在全局设置里配好能听声音的模型', 'Set up a speech model in global settings first'),
            signal: L('字幕没收到这个台，正在重试', 'Captions cannot receive this station, retrying'), rest: L('很久没动，字幕歇了。点一下继续', 'Captions paused after an hour. Click to resume'), gone: L('字幕连不上，正在重试', 'Captions disconnected, retrying') });
        const say = key => { state = key; const text = NOTES()[key] || ''; if (note.textContent !== text) note.textContent = text; note.hidden = !text || (key === 'on' && !view.hidden); if (key !== 'on') view.hidden = true; };

        /** growing：实时字幕正在长的一句，同一句再来就接着写，一直露着最后一行。 */
        function put(item, growing = false) {
            if (item.n < shown) return;
            const again = item.n === shown; shown = item.n;
            line.getAnimations().forEach(move => move.cancel());
            line.children[0].textContent = item.to || item.text;
            line.children[1].textContent = item.to ? item.text : '';
            view.hidden = false; note.hidden = true;
            const more = line.offsetHeight - view.clientHeight;
            const over = line.children[0].offsetHeight - view.clientHeight;   // 边长边出时先保证译文最新的几个字看得见
            if (growing || again) { if (over > 2) line.animate([{ transform: `translateY(${-over}px)` }], { duration: 1, fill: 'forwards' }); }
            else if (more > 2 && !matchMedia('(prefers-reduced-motion: reduce)').matches) line.animate([{ transform: 'none' }, { transform: `translateY(${-more}px)` }], { delay: 1600, duration: Math.max(1500, more * 75), fill: 'forwards' });   // 放不下就慢慢往上走
        }
        function draw() {
            if (box.closest('[hidden]')) return;
            if (digest) seen = digest.n;
            const sum = digest ? `<h4>${esc(digest.title || L('在讲什么', 'What it is about'))}</h4><p>${esc(digest.summary)}</p>${digest.points.length ? `<ul>${digest.points.map(text => `<li>${esc(text)}</li>`).join('')}</ul>` : ''}`
                : `<p class="rw-dim">${esc(L('听两三分钟后，这里会自动归纳节目在讲什么。', 'A summary appears here after a few minutes of listening.'))}</p>`;
            const html = `<section class="rw-sum">${sum}</section>${lines.map(item => `<div class="rw-item"><p>${esc(item.to || item.text)}</p>${item.to ? `<small>${esc(item.text)}</small>` : ''}</div>`).join('')}<p class="rw-dim">${esc(L('由 AI 听写、翻译和归纳，可能有错。', 'Transcribed, translated and summarized by AI. It may be wrong.'))}</p>`;
            if (box.dataset.drawn !== String(html.length) + run + after + seen) { const at = box.scrollTop; box.innerHTML = html; box.scrollTop = at; box.dataset.drawn = String(html.length) + run + after + seen; }
            tip.hidden = true; changed();
        }
        function clear() { for (const one of waiting) clearTimeout(one); waiting.clear(); shown = 0; run = ''; after = 0; lines = []; digest = null; seen = 0; view.hidden = tip.hidden = true; }
        async function look() {
            clearTimeout(timer);
            if (closed) return;
            const mine = turn;
            if (live() && id) {
                if (Date.now() - touched > REST_MS) { say('rest'); return; }
                try {
                    const got = await ask(id, after);
                    if (closed || mine !== turn) return;
                    if (run && got.run !== run) { const kept = lines; clear(); lines = kept; }   // 服务器重启过：编号从头来，已有的字留着
                    run = got.run;
                    for (const item of got.lines) {
                        after = item.n; lines.push(item);
                        if (item.age > OLD_MS) continue;
                        const wait = Math.min(40000, late() - item.age);
                        if (wait <= 0) { put(item); continue; }
                        const show = setTimeout(() => { waiting.delete(show); put(item); }, wait);
                        waiting.add(show);
                    }
                    pace = got.live ? LIVE_MS : ASK_MS;
                    if (got.open && (got.open.to || got.open.text) && late() <= got.open.age) put(got.open, true);   // 网页放得比直播晚时不用，到时候整句一起出
                    lines = lines.slice(-KEEP);
                    if (got.digest && got.digest.n !== digest?.n) {
                        digest = got.digest;
                        if (digest.n !== seen) { tip.textContent = `✦ ${digest.title || L('看摘要', 'Summary')}`; tip.hidden = false; setTimeout(() => { tip.hidden = true; }, TIP_MS); }
                        changed();
                    }
                    if (got.state !== state && !(got.state === 'on' && !view.hidden)) say(got.state);
                    draw();
                } catch (_) { if (!closed && mine === turn) say('gone'); }
            }
            if (!closed && mine === turn) timer = setTimeout(look, pace);
        }
        say('on');
        return {
            draw,
            /** 换台、开关字幕、播放或暂停后叫一声。 */
            update(next) {
                if (next !== id) { id = next; turn++; clear(); say('on'); draw(); }
                else if (live()) turn++; else return;
                clearTimeout(timer); timer = setTimeout(look, 200);
            },
            /** 有人动了小窗。歇着的话接着听。返回是不是刚叫醒。 */
            touch() { touched = Date.now(); if (state !== 'rest') return false; say('on'); turn++; look(); return true; },
            fresh: () => Boolean(digest && digest.n !== seen),
            stop() { closed = true; clearTimeout(timer); clear(); }
        };
    }
    window.RadioWords = { create };
})();
