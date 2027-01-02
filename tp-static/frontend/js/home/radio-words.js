// 广播小窗的字幕、译文和摘要：隔两秒问一次服务器（models/device-radio-words.js），显示在收音机中间那块玻璃上，全文和摘要在侧面板里。
// 关着字幕、没在放、一小时没人碰小窗时都不问，服务器也就停下，不白花模型的钱。
(function () {
    'use strict';
    const ASK_MS = 2000, LIVE_MS = 900, REST_MS = 60 * 60 * 1000, TIP_MS = 15000, LEAD_MS = 1000, OLD_MS = 45000, KEEP = 160;

    /** glass 是玻璃上的字，box 是侧面板。ask(台, 第几句以后) 去取；late() 是小窗比直播晚多少毫秒；live() 现在该不该听。 */
    function create({ glass, box, L, esc, ask, late, live, changed }) {
        let id = '', run = '', after = 0, lines = [], digest = null, seen = 0, state = '', via = '', timer = 0, tipTimer = 0, touched = Date.now(), closed = false, turn = 0, shown = 0, pace = ASK_MS;
        const waiting = new Set();
        glass.innerHTML = '<div class="rw-view"><div class="rw-line"><p class="rw-main" dir="auto"></p><p class="rw-from" dir="auto"></p></div></div><p class="rw-note" role="status"></p><button type="button" class="rw-tip" data-act="notes" hidden></button>';
        const view = glass.querySelector('.rw-view'), line = glass.querySelector('.rw-line'), note = glass.querySelector('.rw-note'), tip = glass.querySelector('.rw-tip');
        const NOTES = () => ({ on: L('正在听…', 'Listening…'), music: L('♪ 正在放音乐', '♪ Music playing'), busy: L('字幕暂时出不来，正在重试', 'Captions are unavailable, retrying'), model: L('先在全局设置里配好能听声音的模型', 'Set up a speech model in global settings first'),
            signal: L('字幕没收到这个台，正在重试', 'Captions cannot receive this station, retrying'), rest: L('很久没动，字幕歇了。点一下继续', 'Captions paused after an hour. Click to resume'), gone: L('字幕连不上，正在重试', 'Captions disconnected, retrying') });
        const say = key => { state = key; const text = NOTES()[key] || ''; if (note.textContent !== text) note.textContent = text; note.hidden = !text || (key === 'on' && !view.hidden); if (key !== 'on') view.hidden = true; };

        // —— 排版：译文大、原文小，字号一档档往下试到整句放得下；还放不下就先收原文，再按标点分页，不滚动 ——
        const SIZES = [1, 0.88, 0.77, 0.67, 0.58], LEAST = 12.5, main = line.children[0], from = line.children[1];
        let item = null, step = 0, pageTimer = 0, rolled = 0;
        const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
        const fits = () => line.offsetHeight <= view.clientHeight + 1;
        const fade = () => { if (!calm()) line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' }); };
        /** 用第几档字号；太小看不清的档返回 false。 */
        function size(n) {
            const wide = glass.parentElement.clientWidth, full = Math.max(LEAST + 1.5, wide * (item.to ? 0.039 : 0.041)), px = Math.max(LEAST, full * SIZES[n]);
            line.style.setProperty('--rw-main', `${px.toFixed(1)}px`);
            line.style.setProperty('--rw-from', `${Math.max(10.5, px * 0.68).toFixed(1)}px`);
            return px > LEAST;
        }
        /** 原文只留放得下的几行，一行都放不下就不显示（✦ 里有全文）。 */
        function trim() {
            const room = view.clientHeight - main.offsetHeight - parseFloat(getComputedStyle(from).marginTop || 0), rows = Math.floor((room + 1) / parseFloat(getComputedStyle(from).lineHeight));
            if (rows > 0) { from.classList.add('is-cut'); from.style.webkitLineClamp = rows; } else from.textContent = '';
        }
        /** 把一长段切成一页页，每页都放得下，尽量断在标点后面。 */
        function pagesOf(text) {
            const pages = [], words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].map(part => part.segment);
            for (let at = 0; at < words.length;) {
                let low = 1, high = words.length - at;
                while (low < high) { const mid = Math.ceil((low + high) / 2); main.textContent = words.slice(at, at + mid).join('').trim(); if (fits()) low = mid; else high = mid - 1; }
                let take = low;
                if (at + low < words.length) for (let n = low; n > low * 0.45; n--) if (/[，。！？；：、,.!?;:،؟]$/.test(words[at + n - 1])) { take = n; break; }
                while (at + take < words.length && take < low && !words[at + take].trim()) take++;
                pages.push(words.slice(at, at + take).join('').trim()); at += take;
            }
            return pages.filter(Boolean);
        }
        /** 这段话大约说了多久：翻页跟着它走，下一句来之前翻完。 */
        const spoken = text => { const han = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length; return Math.max(3600, Math.min(11000, (han / 4.5 + (text.length - han) / 15) * 900)); };
        function roll(to, smooth) {
            const was = rolled; rolled = to;
            line.getAnimations().forEach(move => move.cancel());
            if (to || was) line.animate([{ transform: `translateY(${-(smooth ? was : to)}px)` }, { transform: `translateY(${-to}px)` }], { duration: smooth && !calm() ? 320 : 1, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
        }
        /** growing：还在长的一句，字号只会变小不会来回跳；最小也放不下就整行往上推，一直露着最新的一行。 */
        function lay(growing, fresh) {
            clearTimeout(pageTimer);
            main.textContent = item.to || item.text;
            from.textContent = item.to ? item.text : '';
            from.classList.remove('is-cut'); from.style.webkitLineClamp = '';
            if (!view.clientHeight) return;
            if (fresh || !growing) step = 0;
            let legible = size(step);
            while (!fits() && legible && step < SIZES.length - 1) legible = size(++step);
            if (!fits() && item.to) trim();
            if (fits()) { roll(0, growing && !fresh); return; }
            if (growing) { const row = parseFloat(getComputedStyle(main).lineHeight); roll(Math.ceil((main.offsetHeight - view.clientHeight - 1) / row) * row, !fresh); return; }
            roll(0);
            const text = main.textContent, pages = pagesOf(text), whole = spoken(item.text);
            let at = 0;
            (function turnPage() {
                main.textContent = pages[at];
                if (at) fade();
                if (++at < pages.length) pageTimer = setTimeout(turnPage, Math.max(1500, whole * pages[at - 1].length / text.length));
            })();
        }
        function put(next, growing = false) {
            if (next.n < shown) return;
            const again = next.n === shown;
            if (again && !growing && item && (item.to || item.text) === (next.to || next.text) && item.text === next.text) return;   // 定稿和正在长的一样，不用重排
            shown = next.n; item = next;
            view.hidden = false; note.hidden = true;
            lay(growing || (again && live()), !again);
            if (!again) fade();
        }
        // 小窗变大变小，或者下面冒出摘要标题：能用的地方变了，重新排
        let high = 0, across = 0;
        const roomy = () => {
            const tall = view.clientHeight, wide = view.clientWidth;
            if (!tall || (tall === high && wide === across)) return;
            high = tall; across = wide;
            if (item) lay(pace === LIVE_MS, true);
        };
        let room = new ResizeObserver(roomy);
        room.observe(view);
        function draw() {
            if (box.closest('[hidden]')) return;
            if (digest) seen = digest.n;
            const sum = digest ? `<h4>${esc(digest.title || L('在讲什么', 'What it is about'))}</h4><p>${esc(digest.summary)}</p>${digest.points.length ? `<ul>${digest.points.map(text => `<li>${esc(text)}</li>`).join('')}</ul>` : ''}`
                : `<p class="rw-dim">${esc(L('听两三分钟后，这里会自动归纳节目在讲什么。', 'A summary appears here after a few minutes of listening.'))}</p>`;
            const trouble = ['on', 'music'].includes(state) ? '' : NOTES()[state];
            const html = `${trouble ? `<p class="rw-dim rw-bad">${esc(trouble)}</p>` : ''}<section class="rw-sum">${sum}</section>${lines.map(item => `<div class="rw-item"><p dir="auto">${esc(item.to || item.text)}</p>${item.to ? `<small dir="auto">${esc(item.text)}</small>` : ''}</div>`).join('')}<p class="rw-dim">${esc(L('由 AI 听写、翻译和归纳，可能有错。', 'Transcribed, translated and summarized by AI. It may be wrong.'))}</p>`;
            if (box.dataset.drawn !== String(html.length) + run + after + seen) { const at = box.scrollTop; box.innerHTML = html; box.scrollTop = at; box.dataset.drawn = String(html.length) + run + after + seen; }
            tip.hidden = true; changed();
        }
        function clear() { for (const one of waiting) clearTimeout(one); waiting.clear(); clearTimeout(pageTimer); item = null; shown = 0; run = ''; after = 0; lines = []; digest = null; seen = 0; via = ''; clearTimeout(tipTimer); tip.textContent = ''; view.hidden = tip.hidden = true; }
        async function look() {
            clearTimeout(timer);
            if (closed) return;
            const mine = turn;
            if (live() && id) {
                if (Date.now() - touched > REST_MS) { say('rest'); draw(); return; }
                try {
                    const got = await ask(id, after);
                    if (closed || mine !== turn) return;
                    if (run && got.run !== run) { const kept = lines; clear(); lines = kept; }   // 服务器重启过：编号从头来，已有的字留着
                    run = got.run;
                    for (const item of got.lines) {
                        after = item.n; lines.push(item);
                        if (item.age > OLD_MS) continue;
                        const wait = Math.min(40000, late() - item.age - LEAD_MS);
                        if (wait <= 0) { put(item); continue; }
                        const show = setTimeout(() => { waiting.delete(show); put(item); }, wait);
                        waiting.add(show);
                    }
                    pace = got.live ? LIVE_MS : ASK_MS;
                    if (got.via && got.via !== via) { via = got.via; changed(); }
                    if (got.open && (got.open.to || got.open.text) && late() - LEAD_MS <= got.open.age) put(got.open, true);   // 网页放得比直播晚时不用，到时候整句一起出
                    lines = lines.slice(-KEEP);
                    if (got.digest && got.digest.n !== digest?.n) {
                        digest = got.digest;
                        if (digest.n !== seen) { tip.textContent = `✦ ${digest.title || L('看摘要', 'Summary')}`; tip.hidden = false; clearTimeout(tipTimer); tipTimer = setTimeout(() => { tip.hidden = true; }, TIP_MS); }
                        changed();
                    }
                    if (got.state !== state && !(got.state === 'on' && !view.hidden)) say(got.state);
                    draw();
                } catch (_) { if (!closed && mine === turn) { say('gone'); draw(); } }
            }
            if (!closed && mine === turn) timer = setTimeout(look, pace);
        }
        say('on');
        return {
            draw,
            /** 搬到另一个窗口后，量大小要用那个窗口的。 */
            moved() { room.disconnect(); room = new view.ownerDocument.defaultView.ResizeObserver(roomy); room.observe(view); },
            /** 换台、开关字幕、播放或暂停后叫一声。 */
            update(next) {
                if (next !== id) { id = next; turn++; clear(); say('on'); draw(); }
                else if (live()) turn++; else return;
                clearTimeout(timer); timer = setTimeout(look, 200);
            },
            /** 换了翻译的语言：从头听。 */
            again() { const same = id; id = ''; this.update(same); },
            /** 有人动了小窗。歇着的话接着听。返回是不是刚叫醒。 */
            touch() { touched = Date.now(); if (state !== 'rest') return false; say('on'); turn++; look(); return true; },
            /** 用的是哪种 key：free、paid，还不知道时为空。 */
            via: () => via,
            fresh: () => Boolean(digest && digest.n !== seen),
            stop() { closed = true; room.disconnect(); clearTimeout(timer); clear(); }
        };
    }
    window.RadioWords = { create };
})();
