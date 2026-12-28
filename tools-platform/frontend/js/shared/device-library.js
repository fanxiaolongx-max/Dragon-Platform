// 全局设置 › 硬件设备 里的书架和音乐：上传、删除、看进度。设备联网时直接读这里的内容，自己不存。
// 由 shared/device-settings.js 按需加载；数据来自 /api/device-library（backend/routes/device-library.js），只有本人能看。
(function () {
    'use strict';
    if (window.ToolsDeviceLibrary) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const BOOKS = '.txt,.epub';
    const SONGS = '.mp3,.m4a,.aac,.flac,.wav,.ogg,.opus,.wma,.aiff,.ape';
    const view = { slot: null, data: null, error: '', notice: null, uploading: '', deleting: '', chapters: null };
    const baseName = name => name.replace(/\.[^.]*$/, '');
    const time = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

    async function api(method, path = '', body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const raw = body instanceof Blob;
        const res = await fetch(`/api/device-library${path}`, {
            method, cache: 'no-store', credentials: 'same-origin', body: raw ? body : body && JSON.stringify(body),
            headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || (res.status === 413 ? L('文件太大', 'The file is too big') : `HTTP ${res.status}`));
        return data;
    }

    async function load() {
        try { view.data = await api('GET'); view.error = ''; } catch (error) { view.error = error.message; }
    }

    const btn = (action, text, extra = '') => `<button type="button" class="nds-btn ${extra}" data-library="${action}" ${view.uploading ? 'disabled' : ''}>${text}</button>`;
    const remove = (item, note) => view.deleting === item.id ? `<span class="nds-meta">${note}</span>${btn('keep', L('取消', 'Cancel'))}${btn('delete', L('确定删除', 'Delete'), 'is-danger')}` : btn('delete', L('删除', 'Delete'), 'is-danger');

    function bookRow(book) {
        const chapters = view.chapters?.id === book.id ? view.chapters : null;
        const at = chapters ? chapters.chapters.reduce((found, item, i) => (item.at <= chapters.at ? i : found), 0) : 0;
        const pick = chapters && (chapters.chapters.length ? `<select class="nds-input" data-library-chapter aria-label="${L('从哪一章看起', 'Chapter to read from')}">${chapters.chapters.map((item, i) => `<option value="${item.at}" ${i === at ? 'selected' : ''}>${esc(item.title)}</option>`).join('')}</select>` : `<span class="nds-meta">${L('没找到章节', 'No chapters found')}</span>`);
        return `<div class="nds-row" data-item="${esc(book.id)}" data-kind="books"><div><div class="nds-name">📖 ${esc(book.title)}</div>
            <p class="nds-meta">${L(`${book.chars < 10000 ? `${book.chars} 字` : `${(book.chars / 10000).toFixed(1)} 万字`} · ${book.readAt ? `看到 ${book.percent}%` : '还没看'}`, `${book.chars.toLocaleString('en-US')} characters · ${book.readAt ? `${book.percent}% read` : 'not started'}`)}</p></div>
            <div class="nds-actions">${view.deleting === book.id ? '' : pick || btn('chapters', L('章节', 'Chapters'))}${remove(book, L('删掉后不能恢复', 'This cannot be undone'))}</div></div>`;
    }
    const songRow = song => `<div class="nds-row" data-item="${esc(song.id)}" data-kind="songs"><div><div class="nds-name">🎵 ${esc(song.title)}</div>
            <p class="nds-meta">${[song.artist && esc(song.artist), time(song.ms), song.lyrics ? L('有歌词', 'with lyrics') : L('没有歌词', 'no lyrics')].filter(Boolean).join(' · ')}</p></div>
            <div class="nds-actions">${remove(song, L('删掉后不能恢复', 'This cannot be undone'))}</div></div>`;
    const upload = (kind, accept, text) => `<label class="nds-btn is-main" style="display:inline-flex;align-items:center;${view.uploading ? 'opacity:.55;' : ''}">${text}<input type="file" multiple accept="${accept}" data-library-upload="${kind}" ${view.uploading ? 'disabled' : ''} style="position:absolute;width:1px;height:1px;opacity:0"></label>`;

    function render() {
        if (!view.slot?.isConnected) return;
        const { books = [], songs = [], canPlay = true } = view.data || {};
        const scroll = [...view.slot.querySelectorAll('[data-scroll]')].map(item => item.scrollTop);
        view.slot.innerHTML = `${view.notice || view.uploading ? `<div class="nds-notice ${view.uploading || view.notice.ok ? '' : 'is-error'}" role="status">${esc(view.uploading || view.notice.text)}</div>` : ''}
            <div class="nds-card" data-drop><h3 class="nds-title">${L('书架', 'Books')}</h3>
            <p class="nds-desc">${L('AI Passport 上看的书：长按上键 → 看书和听歌。支持 TXT 和 EPUB，书和进度只存在这台电脑上，只有你能看。', 'Books to read on AI Passport: hold Up → Books and music. TXT and EPUB. Books and progress stay on this computer and only you can see them.')}</p>
            ${view.error ? `<p class="nds-desc nds-off">${esc(view.error)}</p>` : ''}
            <div class="nds-actions" style="margin:10px 0 4px">${upload('books', BOOKS, L('上传书', 'Add books'))}</div>
            <div data-scroll style="max-height:320px;overflow:auto">${books.map(bookRow).join('')}</div></div>
            <div class="nds-card" data-drop><h3 class="nds-title">${L('音乐', 'Music')}</h3>
            <p class="nds-desc">${L('歌和歌词可以一起选：同名的 .lrc 会自动配上，歌曲文件里自带的歌词也能用。', 'Pick songs and lyrics together: an .lrc file with the same name is matched automatically, and lyrics inside the song file work too.')}${canPlay ? '' : ` <span class="nds-off">${L('这台电脑没装 ffmpeg，暂时放不了音乐。', 'ffmpeg is not installed on this computer, so music cannot be played yet.')}</span>`}</p>
            <div class="nds-actions" style="margin:10px 0 4px">${upload('songs', `${SONGS},.lrc`, L('上传歌和歌词', 'Add songs and lyrics'))}</div>
            <div data-scroll style="max-height:320px;overflow:auto">${songs.map(songRow).join('')}</div></div>`;
        view.slot.querySelectorAll('[data-scroll]').forEach((item, i) => { item.scrollTop = scroll[i] || 0; });
    }

    /** 一个个传；歌词最后传，先等它的歌到齐。 */
    async function send(files) {
        if (view.uploading || !files.length) return;
        const ext = file => (/\.[^.]*$/.exec(file.name)?.[0] || '').toLowerCase();
        const lyrics = file => ext(file) === '.lrc';
        const queue = [...files].sort((a, b) => lyrics(a) - lyrics(b));
        const problems = [];
        let done = 0;
        view.notice = null;
        for (const [i, file] of queue.entries()) {
            view.uploading = L(`正在上传 ${i + 1}/${queue.length}：${file.name}`, `Uploading ${i + 1}/${queue.length}: ${file.name}`);
            render();
            try {
                if (lyrics(file)) {
                    const name = baseName(file.name).trim();
                    const song = view.data?.songs.find(item => item.file === name) || view.data?.songs.find(item => item.title === name || `${item.artist} - ${item.title}` === name);
                    if (!song) throw new Error(L('没有同名的歌，请先上传歌', 'no song with the same name; add the song first'));
                    const data = await file.arrayBuffer();
                    let text;
                    try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch (_) { text = new TextDecoder('gb18030').decode(data); }
                    await api('POST', `/songs/${song.id}/lyrics`, { text });
                } else {
                    const kind = BOOKS.split(',').includes(ext(file)) ? 'books' : SONGS.split(',').includes(ext(file)) ? 'songs' : '';
                    if (!kind) throw new Error(L('不支持这种文件', 'this file type is not supported'));
                    if (file.size > (view.data?.limits[kind === 'books' ? 'book' : 'song'] || Infinity)) throw new Error(L('文件太大', 'the file is too big'));
                    await api('POST', `/${kind}?name=${encodeURIComponent(file.name)}`, file);
                }
                done++;
            } catch (error) { problems.push(`${file.name}：${error.message}`); }
            await load();
        }
        view.uploading = '';
        view.notice = problems.length ? { ok: false, text: L(`传好 ${done} 个，${problems.length} 个没成功。`, `${done} added, ${problems.length} failed. `) + problems.join(L('；', '; ')) } : { ok: true, text: L(`传好了，共 ${done} 个。`, `${done} added.`) };
        render();
    }

    async function onClick(event) {
        const action = event.target.closest?.('[data-library]')?.dataset.library;
        const row = event.target.closest?.('[data-item]');
        if (!action || !row || view.uploading) return;
        view.notice = null;
        const { item: id, kind } = row.dataset;
        try {
            if (action === 'keep') view.deleting = '';
            else if (action === 'chapters') view.chapters = await api('GET', `/books/${id}`);
            else if (view.deleting !== id) view.deleting = id;
            else {
                view.deleting = '';
                await api('DELETE', `/${kind}/${id}`);
                await load();
                view.notice = { ok: true, text: L('已删除。', 'Deleted.') };
            }
        } catch (error) { view.notice = { ok: false, text: error.message }; }
        render();
    }

    async function onChange(event) {
        if (event.target.matches?.('[data-library-upload]')) return send(event.target.files);
        if (!event.target.matches?.('[data-library-chapter]')) return;
        const id = event.target.closest('[data-item]').dataset.item;
        const title = event.target.selectedOptions[0].textContent;
        try {
            const book = await api('POST', `/books/${id}`, { at: Number(event.target.value) });
            if (view.chapters?.id === id) view.chapters.at = book.at;
            await load();
            view.notice = { ok: true, text: L(`在设备上重新打开这本书，就从「${title}」开始。`, `Reopen the book on the device to start from "${title}".`) };
        } catch (error) { view.notice = { ok: false, text: error.message }; }
        render();
    }

    /** slot 每次重画都是新的元素；内容留在这里，不用每次重新读。 */
    async function renderInto(slot, { refresh = false } = {}) {
        view.slot = slot;
        slot.addEventListener('click', onClick);
        slot.addEventListener('change', onChange);
        slot.addEventListener('dragover', event => { if (event.target.closest('[data-drop]')) event.preventDefault(); });
        slot.addEventListener('drop', event => {
            if (!event.target.closest('[data-drop]')) return;
            event.preventDefault();
            send(event.dataTransfer.files);
        });
        if (refresh) { view.deleting = ''; view.chapters = null; if (!view.uploading) view.notice = null; }
        if (view.data) render();
        if (refresh || !view.data) { await load(); render(); }
    }

    window.ToolsDeviceLibrary = { render: renderInto };
})();
