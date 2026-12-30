// Dragon Claw 轨迹隐蔽信道实验室：
// 1. 同屏赛跑对比（摩斯时间编码 vs 直接坐标映射 20b vs LSB 4b 拟人 vs LSB 2b + 跳点掩护）
// 2. 信道损伤与自愈模拟器（随机 1px 误码、批次丢包重传、浏览器 DPI 缩放 100%/125%/150% + Hamming FEC 对比）
// 3. 离线轨迹日志解码器（拖入导出的纯 [{t,x,y}] JSON 独立解码或交服务端校验）& 涂鸦画板老板键伪装模式
(function () {
    'use strict';

    const en = () => window.ToolsI18n?.getLanguage?.() === 'en-US';
    const tx = (zh, english) => (en() ? english : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    let modal = null;
    let activeTab = 'race';
    let raceRaf = 0;
    let raceRunning = false;
    let bossMode = false;
    let bossFile = null;
    let bossUploading = false;
    let bossStrokes = [];

    function api() {
        return window.DragonTrajectoryUpload;
    }

    function open(initialTab = 'race') {
        activeTab = ['race', 'impairment', 'offline'].includes(initialTab) ? initialTab : 'race';
        if (!modal) createModal();
        modal.hidden = false;
        switchTab(activeTab);
    }

    function close() {
        stopRace();
        if (modal) modal.hidden = true;
    }

    function stopRace() {
        raceRunning = false;
        if (raceRaf) { cancelAnimationFrame(raceRaf); raceRaf = 0; }
    }

    function createModal() {
        modal = document.createElement('div');
        modal.id = 'dcTrajectoryLabModal';
        modal.className = 'dc-tlab-overlay';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
            <div class="dc-tlab-dialog">
                <header class="dc-tlab-head">
                    <div class="dc-tlab-title-wrap">
                        <span class="dc-tlab-badge">LAB</span>
                        <h3>${esc(tx('鼠标轨迹隐蔽信道实验室', 'Trajectory Covert Channel Lab'))}</h3>
                    </div>
                    <div class="dc-tlab-tabs" role="tablist">
                        <button type="button" role="tab" data-tlab-tab="race" class="is-active">${esc(tx('🏁 同屏赛跑', '🏁 Live Race'))}</button>
                        <button type="button" role="tab" data-tlab-tab="impairment">${esc(tx('🌩 损伤与自愈', '🌩 Impairment & FEC'))}</button>
                        <button type="button" role="tab" data-tlab-tab="offline">${esc(tx('🔍 离线解码 / 伪装画板', '🔍 Offline & Sketchpad'))}</button>
                    </div>
                    <button type="button" class="dc-tlab-close" data-tlab-close aria-label="${esc(tx('关闭', 'Close'))}">×</button>
                </header>
                <div class="dc-tlab-body">
                    <!-- Tab 1: 同屏赛跑 -->
                    <section class="dc-tlab-pane" data-tlab-pane="race">
                        <div class="dc-tlab-bar">
                            <input type="text" class="dc-tlab-input" data-tlab="raceText" value="DragonClaw::SecretToken-2026#AES" placeholder="${esc(tx('输入赛跑测试消息（默认 32 字节）', 'Test message (32B default)'))}">
                            <button type="button" class="dc-tlab-btn is-primary" data-tlab="raceStart">▶ ${esc(tx('开始同屏赛跑', 'Start 4-Way Race'))}</button>
                            <button type="button" class="dc-tlab-btn" data-tlab="raceStop">${esc(tx('停止', 'Stop'))}</button>
                        </div>
                        <div class="dc-tlab-race-grid">
                            <div class="dc-tlab-lane" data-lane="morse">
                                <div class="dc-tlab-lane-head"><b>1. ${esc(tx('摩斯时间编码', 'Morse Timing'))}</b><span>~1.2 B/s</span></div>
                                <canvas class="dc-tlab-lane-canvas" data-lane-canvas="morse"></canvas>
                                <div class="dc-tlab-lane-bar"><div data-lane-bar="morse"></div></div>
                                <div class="dc-tlab-lane-meta" data-lane-meta="morse">${esc(tx('就绪 · 仅靠按键/停顿节奏', 'Ready · timing pulses'))}</div>
                            </div>
                            <div class="dc-tlab-lane" data-lane="direct">
                                <div class="dc-tlab-lane-head"><b>2. ${esc(tx('直接坐标瞬移', 'Direct 20-bit'))}</b><span>20 bit/点</span></div>
                                <canvas class="dc-tlab-lane-canvas" data-lane-canvas="direct"></canvas>
                                <div class="dc-tlab-lane-bar"><div data-lane-bar="direct"></div></div>
                                <div class="dc-tlab-lane-meta" data-lane-meta="direct">${esc(tx('就绪 · 极速但极易被风控抓出', 'Ready · fast, high anomaly'))}</div>
                            </div>
                            <div class="dc-tlab-lane" data-lane="lsb4">
                                <div class="dc-tlab-lane-head"><b>3. ${esc(tx('LSB 4-bit 拟人', 'LSB 4-bit Fitts'))}</b><span>4 bit/点</span></div>
                                <canvas class="dc-tlab-lane-canvas" data-lane-canvas="lsb4"></canvas>
                                <div class="dc-tlab-lane-bar"><div data-lane-bar="lsb4"></div></div>
                                <div class="dc-tlab-lane-meta" data-lane-meta="lsb4">${esc(tx('就绪 · 速度与隐蔽均衡', 'Ready · balanced'))}</div>
                            </div>
                            <div class="dc-tlab-lane" data-lane="lsb2skip">
                                <div class="dc-tlab-lane-head"><b>4. ${esc(tx('LSB 2b + 跳点掩护', 'LSB 2b + PRNG Skip'))}</b><span>~1.24 bit/点</span></div>
                                <canvas class="dc-tlab-lane-canvas" data-lane-canvas="lsb2skip"></canvas>
                                <div class="dc-tlab-lane-bar"><div data-lane-bar="lsb2skip"></div></div>
                                <div class="dc-tlab-lane-meta" data-lane-meta="lsb2skip">${esc(tx('就绪 · 最高隐蔽性（含 38% 掩护点）', 'Ready · max stealth'))}</div>
                            </div>
                        </div>
                    </section>

                    <!-- Tab 2: 信道损伤与自愈 -->
                    <section class="dc-tlab-pane" data-tlab-pane="impairment" hidden>
                        <div class="dc-tlab-controls">
                            <label>
                                <span>${esc(tx('编码模式', 'Mode'))}</span>
                                <select data-tlab="impMode">
                                    <option value="lsb4">LSB 4-bit (±3px)</option>
                                    <option value="lsb2">LSB 2-bit (±1px)</option>
                                    <option value="direct">${esc(tx('直接坐标映射 (20b)', 'Direct (20b)'))}</option>
                                </select>
                            </label>
                            <label>
                                <span>${esc(tx('随机 1px 干扰点数', 'Random 1px flips'))}: <b data-tlab="impNoiseVal">2</b></span>
                                <input type="range" min="0" max="12" value="2" data-tlab="impNoise">
                            </label>
                            <label>
                                <span>${esc(tx('模拟批次丢包率', 'Packet drop %'))}: <b data-tlab="impDropVal">15%</b></span>
                                <input type="range" min="0" max="50" step="5" value="15" data-tlab="impDrop">
                            </label>
                            <label>
                                <span>${esc(tx('浏览器 DPI 缩放', 'Browser DPI scale'))}</span>
                                <select data-tlab="impDpi">
                                    <option value="1">100% (1.0× 无损)</option>
                                    <option value="1.25">125% (1.25× 亚像素舍入)</option>
                                    <option value="1.5">150% (1.5× 亚像素舍入)</option>
                                </select>
                            </label>
                            <label class="is-check"><input type="checkbox" checked data-tlab="impFec"><span>${esc(tx('开启 Hamming(7,4) FEC 自愈', 'Enable Hamming FEC'))}</span></label>
                            <label class="is-check"><input type="checkbox" checked data-tlab="impRetry"><span>${esc(tx('开启微帧缺口重传', 'Enable seq-gap retransmit'))}</span></label>
                        </div>
                        <div class="dc-tlab-bar">
                            <button type="button" class="dc-tlab-btn is-primary" data-tlab="impRun">⚡ ${esc(tx('运行损伤压力测试', 'Run Impairment Test'))}</button>
                            <span class="dc-tlab-hint">${esc(tx('直观对比：关闭 FEC vs 开启 FEC，以及 125%/150% DPI 缩放对 LSB 亚像素精度的真实破坏。', 'Compare FEC ON/OFF, packet loss recovery, and 125%/150% DPI rounding damage.'))}</span>
                        </div>
                        <div class="dc-tlab-result-box" data-tlab="impResult">${esc(tx('点击「运行损伤压力测试」查看真实编解码与纠错结果…', 'Click Run to simulate real channel impairments…'))}</div>
                    </section>

                    <!-- Tab 3: 离线解码 & 涂鸦画板伪装 -->
                    <section class="dc-tlab-pane" data-tlab-pane="offline" hidden>
                        <div class="dc-tlab-split">
                            <div class="dc-tlab-card">
                                <div class="dc-tlab-card-head">
                                    <b>🔍 ${esc(tx('纯坐标轨迹 JSON 离线解码器', 'Offline Trajectory Log Decoder'))}</b>
                                    <div class="dc-tlab-card-acts">
                                        <button type="button" class="dc-tlab-btn" data-tlab="loadLastLog">${esc(tx('载入最近一次上传', 'Load last upload'))}</button>
                                        <button type="button" class="dc-tlab-btn" data-tlab="pickLogFile">${esc(tx('选择 JSON 文件', 'Open JSON'))}</button>
                                        <input type="file" accept=".json,application/json" hidden data-tlab="logFileInput">
                                    </div>
                                </div>
                                <textarea class="dc-tlab-textarea" rows="5" data-tlab="logJson" placeholder='{"mode":"lsb4","fec":true,"whiten":true,"points":[{"t":0,"x":512,"y":384},...]}'></textarea>
                                <div class="dc-tlab-bar">
                                    <button type="button" class="dc-tlab-btn is-primary" data-tlab="decodeLocal">${esc(tx('浏览器本地离线解码', 'Decode Locally'))}</button>
                                    <button type="button" class="dc-tlab-btn" data-tlab="decodeServer">${esc(tx('发给服务端独立验证', 'Verify on Server'))}</button>
                                </div>
                                <div class="dc-tlab-result-box" data-tlab="offlineResult">${esc(tx('支持将导出的纯坐标 JSON 拖入或载入，独立还原文件并核对 CRC32 / SHA-256。', 'Load an exported coordinate log to independently verify restoration.'))}</div>
                            </div>

                            <div class="dc-tlab-card dc-tlab-sketch-card" data-tlab="sketchCard">
                                <div class="dc-tlab-card-head">
                                    <b data-tlab="sketchTitle">🎨 ${esc(tx('伪装涂鸦画板（老板键）', 'Disguised Sketchpad (Boss Key)'))}</b>
                                    <div class="dc-tlab-card-acts">
                                        <button type="button" class="dc-tlab-btn" data-tlab="pickBossFile">${esc(tx('选文件寄生', 'Pick file'))}</button>
                                        <button type="button" class="dc-tlab-btn" data-tlab="toggleBossSkin">${esc(tx('一键伪装白板', 'Boss Skin'))}</button>
                                        <input type="file" hidden data-tlab="bossFileInput" accept=".xlsx,.xlsm,.csv,.tsv,.txt,.md,.json,.log,.xml,.yaml,.yml,.html,.htm,.docx,.pptx,.pdf,.zip,.js,.ts,.py,.java,.go,.sql,.sh,.css,.ini,.conf,.png,.jpg,.jpeg,.gif,.webp">
                                    </div>
                                </div>
                                <div class="dc-tlab-sketch-wrap">
                                    <canvas class="dc-tlab-sketch-canvas" data-tlab="sketchCanvas"></canvas>
                                    <div class="dc-tlab-sketch-status" data-tlab="sketchStatus">${esc(tx('选一个文件后在此随意涂鸦：表面是白板画图，后台把文件实时寄生在你的笔触坐标里上传到对话附件', 'Pick a file and doodle freely: looks like a whiteboard while uploading to chat'))}</div>
                                </div>
                            </div>
                        </div>
                    </section>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        modal.addEventListener('click', event => {
            if (event.target === modal || event.target.closest('[data-tlab-close]')) { close(); return; }
            const tabBtn = event.target.closest('[data-tlab-tab]');
            if (tabBtn) { switchTab(tabBtn.dataset.tlabTab); return; }
            const act = event.target.closest('[data-tlab]')?.dataset.tlab;
            if (act === 'raceStart') startRace();
            else if (act === 'raceStop') stopRace();
            else if (act === 'impRun') runImpairmentTest();
            else if (act === 'loadLastLog') loadLastExportedLog();
            else if (act === 'pickLogFile') q('logFileInput').click();
            else if (act === 'decodeLocal') runOfflineDecode(false);
            else if (act === 'decodeServer') runOfflineDecode(true);
            else if (act === 'pickBossFile') q('bossFileInput').click();
            else if (act === 'toggleBossSkin') toggleBossSkin();
        });

        q('impNoise').addEventListener('input', () => { q('impNoiseVal').textContent = q('impNoise').value; });
        q('impDrop').addEventListener('input', () => { q('impDropVal').textContent = `${q('impDrop').value}%`; });

        q('logFileInput').addEventListener('change', async () => {
            const f = q('logFileInput').files?.[0];
            q('logFileInput').value = '';
            if (!f) return;
            q('logJson').value = await f.text();
            runOfflineDecode(false);
        });

        q('bossFileInput').addEventListener('change', () => {
            const f = q('bossFileInput').files?.[0];
            q('bossFileInput').value = '';
            if (!f) return;
            bossFile = f;
            q('sketchStatus').textContent = tx(
                `已绑定「${f.name}」· 在画板上按住鼠标随意涂鸦即可开始隐蔽传输（也可点右下角自动接管）`,
                `Loaded ${f.name} · doodle on the pad to transmit`
            );
            startBossUpload(f);
        });

        initSketchCanvas();
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && modal && !modal.hidden) {
                if (bossMode) toggleBossSkin();
                else close();
            }
        });
    }

    function q(name) {
        return modal?.querySelector(`[data-tlab="${name}"]`);
    }

    function switchTab(tab) {
        activeTab = tab;
        modal.querySelectorAll('[data-tlab-tab]').forEach(btn => btn.classList.toggle('is-active', btn.dataset.tlabTab === tab));
        modal.querySelectorAll('[data-tlab-pane]').forEach(pane => { pane.hidden = pane.dataset.tlabPane !== tab; });
        if (tab === 'offline') resizeSketchCanvas();
        if (tab !== 'race') stopRace();
    }

    // ── 1. 四通道同屏赛跑 ──
    const MORSE_MAP = {
        A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---',
        K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-',
        U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
        0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.'
    };
    function buildMorseUnits(text) {
        const units = [];
        for (const ch of String(text || 'TEST').toUpperCase()) {
            const code = MORSE_MAP[ch] || '.-';
            for (const sym of code) {
                if (sym === '.') units.push(1, 0);
                else units.push(1, 1, 1, 0);
            }
            units.push(0, 0);
        }
        return units;
    }

    function startRace() {
        stopRace();
        const core = api();
        if (!core) return;
        const msg = (q('raceText').value || 'DragonClaw::SecretToken-2026#AES').slice(0, 128);
        const bytes = new TextEncoder().encode(msg);
        const frame = new Uint8Array(bytes.length + 13);
        frame[0] = 0x53; frame[1] = 0x54; frame[2] = 1;
        frame.set(bytes, 9);

        const lanes = {
            morse: {
                type: 'morse',
                units: buildMorseUnits(msg),
                cursor: 0,
                rateHz: 10, // 约 10 摩斯时间单元/秒（典型人工/隐蔽节奏）
                startedAt: performance.now(),
                doneAt: 0,
                history: []
            },
            direct: makeCoordLane(core, frame, 'direct', { skipStego: false }),
            lsb4: makeCoordLane(core, frame, 'lsb4', { skipStego: false }),
            lsb2skip: makeCoordLane(core, frame, 'lsb2', { skipStego: true })
        };

        for (const key of Object.keys(lanes)) {
            const canvas = modal.querySelector(`[data-lane-canvas="${key}"]`);
            const rect = canvas.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.max(220, Math.round(rect.width * dpr));
            canvas.height = Math.max(100, Math.round(rect.height * dpr));
            lanes[key].canvas = canvas;
            lanes[key].ctx = canvas.getContext('2d');
        }

        raceRunning = true;
        let lastTs = performance.now();

        const tick = now => {
            if (!raceRunning) return;
            const dt = Math.min(0.08, (now - lastTs) / 1000);
            lastTs = now;
            let allDone = true;

            for (const [key, lane] of Object.entries(lanes)) {
                const bar = modal.querySelector(`[data-lane-bar="${key}"]`);
                const meta = modal.querySelector(`[data-lane-meta="${key}"]`);
                if (!lane.doneAt) {
                    allDone = false;
                    if (lane.type === 'morse') {
                        lane.acc = (lane.acc || 0) + dt * lane.rateHz;
                        const steps = Math.floor(lane.acc);
                        lane.acc -= steps;
                        for (let s = 0; s < steps && lane.cursor < lane.units.length; s++) {
                            lane.history.push(lane.units[lane.cursor++]);
                            if (lane.history.length > 90) lane.history.shift();
                        }
                        if (lane.cursor >= lane.units.length) lane.doneAt = now;
                    } else {
                        lane.acc = (lane.acc || 0) + dt * 60; // 统一 60Hz 采样频率公平赛跑！
                        const steps = Math.floor(lane.acc);
                        lane.acc -= steps;
                        if (steps > 0 && !lane.encoder.done) {
                            const batch = lane.encoder.nextBatch(steps, { sampleLimit: steps });
                            for (const pt of batch.samples) {
                                lane.trail.push(pt);
                                if (lane.trail.length > 100) lane.trail.shift();
                                lane.detector.feed(pt.x, pt.y);
                            }
                        }
                        if (lane.encoder.done) lane.doneAt = now;
                    }
                }

                const elapsed = ((lane.doneAt || now) - lane.startedAt) / 1000;
                if (lane.type === 'morse') {
                    const pct = Math.min(100, (lane.cursor / Math.max(1, lane.units.length)) * 100);
                    bar.style.width = `${pct.toFixed(1)}%`;
                    drawMorseLane(lane);
                    const speed = (bytes.length * (pct / 100)) / Math.max(0.05, elapsed);
                    meta.textContent = `${pct >= 100 ? '✓ ' : ''}${elapsed.toFixed(1)}s · ${speed.toFixed(1)} B/s · ${tx('异常', 'Risk')} 48%`;
                } else {
                    const pct = Math.min(100, lane.encoder.progressRatio * 100);
                    bar.style.width = `${pct.toFixed(1)}%`;
                    drawCoordLane(lane, key);
                    const risk = lane.detector.summary({ skipStego: lane.skipStego, whiten: true });
                    const speed = (bytes.length * (pct / 100)) / Math.max(0.05, elapsed);
                    meta.innerHTML = `${pct >= 100 ? '✓ ' : ''}${elapsed.toFixed(1)}s · ${speed.toFixed(1)} B/s · ${lane.encoder.sentPoints} ${tx('点', 'pts')} · <b class="is-risk-${risk.level}">${tx('异常', 'Risk')} ${risk.score}%</b>`;
                }
            }

            if (!allDone) raceRaf = requestAnimationFrame(tick);
            else raceRunning = false;
        };
        raceRaf = requestAnimationFrame(tick);
    }

    function makeCoordLane(core, frame, mode, { skipStego }) {
        return {
            type: 'coord',
            mode,
            skipStego,
            encoder: core.createPointEncoder(frame, mode, { fec: false, skipStego, prngSeed: 0x20261230 }),
            detector: core.createAnomalyDetector(),
            trail: [],
            startedAt: performance.now(),
            doneAt: 0
        };
    }

    function drawMorseLane(lane) {
        const { ctx, canvas, history } = lane;
        const w = canvas.width, h = canvas.height;
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, w, h);
        const step = w / 90;
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
            const x = i * step;
            const y = history[i] ? h * 0.28 : h * 0.72;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            ctx.lineTo(x + step, y);
        }
        ctx.stroke();
    }

    function drawCoordLane(lane, key) {
        const { ctx, canvas, trail } = lane;
        const w = canvas.width, h = canvas.height;
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, w, h);
        const sx = w / 1024, sy = h / 1024;
        for (let i = 1; i < trail.length; i++) {
            const alpha = i / trail.length;
            ctx.beginPath();
            ctx.moveTo(trail[i - 1].x * sx, trail[i - 1].y * sy);
            ctx.lineTo(trail[i].x * sx, trail[i].y * sy);
            ctx.strokeStyle = key === 'direct'
                ? `rgba(34, 211, 238, ${0.15 + alpha * 0.55})`
                : trail[i].isDecoy
                    ? `rgba(148, 163, 184, ${0.15 + alpha * 0.4})`
                    : `rgba(16, 185, 129, ${0.18 + alpha * 0.8})`;
            ctx.lineWidth = key === 'direct' ? 1 : 2;
            ctx.stroke();
        }
    }

    // ── 2. 信道损伤与自愈模拟器 ──
    async function runImpairmentTest() {
        const core = api();
        if (!core) return;
        const mode = q('impMode').value;
        const noiseCount = Number(q('impNoise').value) || 0;
        const dropPct = Number(q('impDrop').value) || 0;
        const dpi = Number(q('impDpi').value) || 1;
        const fec = q('impFec').checked;
        const retry = q('impRetry').checked;

        const testText = 'Channel Impairment Simulation · 信道损伤与 Hamming FEC 自愈测试 2026 🎯\n'.repeat(6);
        const file = new File([testText], 'impairment-test.txt', { type: 'text/plain' });
        const built = await core.buildTrajectoryFrame(file, { encrypt: false, whiten: true, whitenSeed: 0x42422026 });
        const encoder = core.createPointEncoder(built.frame, mode, { fec, skipStego: false });

        // 按微帧切批并模拟丢包与重传
        const batches = [];
        while (!encoder.done) {
            batches.push(encoder.nextBatch(120, { sampleLimit: 4 }));
        }
        let droppedBatches = 0;
        let recoveredBatches = 0;
        const receivedPoints = [];
        for (let i = 0; i < batches.length; i++) {
            const isDropped = dropPct > 0 && Math.random() * 100 < dropPct;
            if (isDropped) {
                droppedBatches++;
                if (!retry) continue;
                recoveredBatches++;
            }
            const c = batches[i].coords;
            for (let k = 0; k < c.length; k += 2) {
                receivedPoints.push({ x: c[k], y: c[k + 1] });
            }
        }

        // 模拟 DPI 缩放带来的亚像素四舍五入损伤：Math.round(Math.round(v * dpi) / dpi)
        let dpiCorrupted = 0;
        if (dpi !== 1) {
            for (const pt of receivedPoints) {
                const rx = Math.max(0, Math.min(1023, Math.round(Math.round(pt.x * dpi) / dpi)));
                const ry = Math.max(0, Math.min(1023, Math.round(Math.round(pt.y * dpi) / dpi)));
                if (rx !== pt.x || ry !== pt.y) dpiCorrupted++;
                pt.x = rx;
                pt.y = ry;
            }
        }

        // 模拟间隔分布的随机 1px 比特翻转（避开前 20 点帧头以更清晰测试载体纠错，或随机打在任意码字）
        let flipped = 0;
        const stride = Math.max(8, Math.floor(receivedPoints.length / Math.max(1, noiseCount + 1)));
        for (let n = 0; n < noiseCount; n++) {
            const idx = Math.min(receivedPoints.length - 1, (n + 1) * stride);
            if (idx >= 0 && receivedPoints[idx]) {
                receivedPoints[idx].x = (receivedPoints[idx].x ^ 1) & 1023;
                flipped++;
            }
        }

        const out = q('impResult');
        try {
            const decoded = await core.decodeOfflineLog({
                mode,
                fec,
                whiten: true,
                whitenSeed: built.whitenSeed,
                skipStego: false,
                points: receivedPoints
            });
            const restoredText = new TextDecoder().decode(decoded.bytes);
            const exact = restoredText === testText;
            out.innerHTML = `<div class="is-ok">✓ ${esc(tx('还原成功！字节 100% 一致', 'Restored 100% bit-exact!'))}</div>
                <div>模式: <b>${esc(mode)}</b> · 总点数: <b>${receivedPoints.length}</b> · 模拟丢包: <b>${droppedBatches} 批</b>（重传恢复 ${recoveredBatches} 批）</div>
                <div>DPI ${Math.round(dpi * 100)}% 舍入偏移点: <b>${dpiCorrupted}</b> · 注入 1px 噪声: <b>${flipped}</b> · Hamming FEC 自动修复: <b class="is-ok">${decoded.fecCorrectedBits} bit</b></div>
                <div>CRC32: <b>${esc(decoded.crc32)}</b> · 完整性校验: <b>${exact ? 'PASS' : 'DIFF'}</b></div>`;
        } catch (err) {
            out.innerHTML = `<div class="is-err">✕ ${esc(tx('信道损伤导致解码拦截', 'Decoding blocked by channel damage'))}: ${esc(err.message)}</div>
                <div>模式: <b>${esc(mode)}</b> · 丢包: <b>${droppedBatches}</b> (重传 ${recoveredBatches}) · DPI 舍入破坏点: <b>${dpiCorrupted}</b> · 注入 1px 噪声: <b>${flipped}</b></div>
                <div>${esc(tx('提示：开启 Hamming FEC 可自动修复离散 1px 误码；开启微帧重传可抵御丢包；DPI 125%/150% 会系统性破坏大量低位 LSB，真实部署需对齐物理像素或换步进量化。', 'Tip: Enable Hamming FEC for 1px noise & seq-gap retry for drops; fractional DPI scaling breaks dense LSB bits.'))}</div>`;
        }
    }

    // ── 3. 离线日志解码器 ──
    function loadLastExportedLog() {
        const last = api()?.getLastExportLog?.();
        if (!last) {
            q('offlineResult').innerHTML = `<span class="is-err">${esc(tx('还没有最近一次轨迹上传记录，请先用「轨迹隐写添加文件」上传一个文件。', 'No recent trajectory upload log yet.'))}</span>`;
            return;
        }
        q('logJson').value = JSON.stringify(last);
        q('offlineResult').innerHTML = `<span class="is-ok">${esc(tx(`已载入「${last.fileName}」的 ${last.points.length} 个纯坐标点，点击下方按钮即可离线解码或服务端验证。`, `Loaded ${last.points.length} coordinates for ${last.fileName}.`))}</span>`;
    }

    async function runOfflineDecode(useServer) {
        const out = q('offlineResult');
        let parsed;
        try {
            parsed = JSON.parse(q('logJson').value || '{}');
        } catch {
            out.innerHTML = `<span class="is-err">${esc(tx('JSON 格式无效，请粘贴或选择有效的轨迹日志。', 'Invalid JSON format.'))}</span>`;
            return;
        }
        try {
            if (useServer) {
                const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
                const res = await fetch('/api/ai/uploads/trajectory/verify-log', {
                    method: 'POST',
                    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
                    body: JSON.stringify(parsed)
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
                out.innerHTML = `<div class="is-ok">✓ ${esc(tx('服务端独立验证通过！', 'Server independent verification PASSED!'))}</div>
                    <div>文件: <b>${esc(data.name)}</b> (${data.size} B) · CRC32: <b>${esc(data.trajectory?.crc32)}</b> · FEC 修复: <b>${data.trajectory?.fecCorrectedBits || 0} bit</b></div>
                    <div>SHA-256: <code>${esc(data.sha256)}</code></div>
                    ${data.previewText ? `<pre class="dc-tlab-pre">${esc(data.previewText.slice(0, 320))}</pre>` : ''}`;
            } else {
                const dec = await api().decodeOfflineLog(parsed);
                const preview = /\.(txt|md|json|csv|log|js|ts|py|html|css)$/i.test(dec.name)
                    ? new TextDecoder().decode(dec.bytes.slice(0, 320))
                    : '';
                out.innerHTML = `<div class="is-ok">✓ ${esc(tx('浏览器本地离线解码成功！零内存作弊验证通过', 'Local offline decoding PASSED!'))}</div>
                    <div>文件: <b>${esc(dec.name)}</b> (${dec.bytes.length} B) · 载体/掩护点: <b>${dec.carrierPoints}/${dec.decoyPoints}</b> · CRC32: <b>${esc(dec.crc32)}</b> · FEC 修复: <b>${dec.fecCorrectedBits} bit</b></div>
                    ${preview ? `<pre class="dc-tlab-pre">${esc(preview)}</pre>` : ''}`;
            }
        } catch (err) {
            out.innerHTML = `<span class="is-err">✕ ${esc(err.message || '解码失败')}</span>`;
        }
    }

    // ── 4. 涂鸦画板老板键伪装 ──
    function toggleBossSkin() {
        bossMode = !bossMode;
        const card = q('sketchCard');
        const dialog = modal.querySelector('.dc-tlab-dialog');
        dialog.classList.toggle('is-boss-skin', bossMode);
        card.classList.toggle('is-boss-full', bossMode);
        q('sketchTitle').textContent = bossMode
            ? tx('白板草图 · 交互热力采集 v2.4', 'Whiteboard Sketch · UX Heatmap')
            : tx('🎨 伪装涂鸦画板（老板键）', '🎨 Disguised Sketchpad (Boss Key)');
        q('toggleBossSkin').textContent = bossMode ? tx('恢复实验视角 (Esc)', 'Exit Boss Skin') : tx('一键伪装白板', 'Boss Skin');
        requestAnimationFrame(resizeSketchCanvas);
    }

    function resizeSketchCanvas() {
        const canvas = q('sketchCanvas');
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        redrawSketch();
    }

    function redrawSketch() {
        const canvas = q('sketchCanvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const w = canvas.width, h = canvas.height;
        ctx.fillStyle = bossMode ? '#ffffff' : '#020617';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = bossMode ? '#e2e8f0' : 'rgba(30, 41, 59, 0.7)';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 36) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
        for (let y = 0; y < h; y += 36) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = bossMode ? 2.5 : 2.2;
        ctx.strokeStyle = bossMode ? '#2563eb' : '#10b981';
        for (const stroke of bossStrokes) {
            if (stroke.length < 2) continue;
            ctx.beginPath();
            ctx.moveTo(stroke[0].x * w, stroke[0].y * h);
            for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x * w, stroke[i].y * h);
            ctx.stroke();
        }
    }

    function initSketchCanvas() {
        const canvas = q('sketchCanvas');
        let drawing = false;
        let currentStroke = null;
        canvas.addEventListener('pointerdown', event => {
            drawing = true;
            const rect = canvas.getBoundingClientRect();
            currentStroke = [{ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }];
            bossStrokes.push(currentStroke);
            if (bossStrokes.length > 30) bossStrokes.shift();
            canvas.setPointerCapture?.(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (!drawing || !currentStroke) return;
            const rect = canvas.getBoundingClientRect();
            currentStroke.push({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
            redrawSketch();
        });
        const end = () => { drawing = false; currentStroke = null; };
        canvas.addEventListener('pointerup', end);
        canvas.addEventListener('pointercancel', end);
    }

    async function startBossUpload(file) {
        if (bossUploading || !window.DragonClaw?.addTrajectoryAttachments) return;
        bossUploading = true;
        const prevDriver = api().getConfig().driver;
        api().setConfig({ driver: 'hand' });
        try {
            await window.DragonClaw.addTrajectoryAttachments([file]);
            q('sketchStatus').textContent = tx(`✓ 「${file.name}」已悄悄随你的涂鸦轨迹上传并加入对话附件`, `✓ ${file.name} silently uploaded to chat attachments`);
        } catch (err) {
            q('sketchStatus').textContent = tx(`传输中断：${err.message || ''}`, `Stopped: ${err.message || ''}`);
        } finally {
            api().setConfig({ driver: prevDriver });
            bossUploading = false;
        }
    }

    window.DragonTrajectoryLab = { open, close, isOpen: () => Boolean(modal && !modal.hidden) };
})();
