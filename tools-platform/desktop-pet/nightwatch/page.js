(() => {
    'use strict';
    const params = new URLSearchParams(location.search), number = (key, fallback) => { const value = parseFloat(params.get(key)); return Number.isFinite(value) ? value : fallback; };
    const [glass, canvas, veil] = ['glyphs', 'stage', 'effects'].map(id => document.getElementById(id));
    const width = innerWidth, height = innerHeight, ratio = devicePixelRatio || 1, eco = params.get('eco') === '1';
    const scale = Math.min(ratio, Math.sqrt(24000000 / (width * height)), 15000 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    const { themes, scenes } = NightwatchArt, scene = Object.hasOwn(scenes, params.get('scene') || '') ? params.get('scene') : 'rain';
    const theme = themes[Object.hasOwn(themes, params.get('theme') || '') ? params.get('theme') : 'ice'];
    // 各屏共用起始时刻和种子，时间一律由共同时钟得出，不各自累加
    const epoch = number('epoch', Date.now()), seed = number('seed', Math.floor(Math.random()*1e6)), index = number('index', 0), aligned = params.get('aligned') === '1';
    const clock = () => Math.max(0, (performance.timeOrigin + performance.now() - epoch)/1000);
    const list = (key, fallback) => { const value = (params.get(key) || '').split(',').map(Number); return value.length === fallback.length && value.every(Number.isFinite) ? value : fallback; };
    const unit = Math.min(height, width*1.25)/2, world = list('world', [-width/2/unit, -height/2/unit, width/unit, height/unit]), extent = list('extent', [world[0], world[0] + world[2]]);
    const createStage = overlay => new NightwatchStage.Stage({
        ctx, width, height, scale, overlay, index, scene, theme: params.get('theme'),
        createCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) })
    });

    // 除经典数字雨外都由 WebGL 绘制；显卡不支持或中途丢失时改用二维画面
    let engine = null, stage;
    function giveUp() {
        if (!engine) return;
        const { gl } = engine, { deep, dark } = stage;
        engine = null; glass.hidden = true; ctx.resetTransform();
        stage = window.nightwatchStage = Object.assign(createStage(false), { deep, dark, time: stage.time });
        gl.getExtension('WEBGL_lose_context')?.loseContext();   // 释放显存
    }
    if (scene !== 'classic') {
        try {
            engine = scene === 'rain'
                ? new NightwatchGlyphs.Glyphs({ canvas: glass, width, height, theme, span: aligned ? { world, extent, seed, index } : null, first: params.get('form'),
                    // 普通屏超采样到 1.5 倍，高分屏至多原生分辨率；所有屏幕合计约 840 万像素
                    scale: Math.min(Math.max(ratio, 1.5), Math.sqrt((eco ? 2100000 : Math.max(2100000, 8400000 * number('share', 1))) / (width * height))) })
                : new NightwatchScenes.Scenes({ canvas: glass, name: scene, width, height, theme, world, extent, seed, scale: ratio, share: number('share', 1), eco });
            if (eco) engine.fps = Math.min(engine.fps, 30);
            glass.hidden = false;
            glass.addEventListener('webglcontextlost', giveUp);
        } catch (error) { console.warn(error); engine = null; glass.hidden = true; }
    }
    stage = createStage(Boolean(engine));

    let effects = null;
    try { effects = new NightwatchEffects.Effects({ canvas: veil, width, height, ratio, theme, world, extent, seed }); }
    catch (error) { console.warn(error); }
    if (effects) veil.addEventListener('webglcontextlost', () => { effects = null; veil.hidden = true; });

    const corner = new NightwatchCorner.Corner({ width, height });
    let info = null;
    window.nightwatchInfo = value => { info = value; };

    // Agent 活动：在忙的数量让画面更活跃，完成一个就绽放一次
    let working = 0, finished = null, bloomAt = -100, bloomSeed = 0;
    window.nightwatchActivity = value => {
        if (!value) return;
        working = Math.max(0, value.active | 0);
        if (finished !== null && value.done > finished) { bloomAt = clock(); bloomSeed = value.done % 97; }
        finished = value.done;
    };

    // 桌面崩解：截图铺满后碎成粒子；退场时粒子飞回，再淡出露出真正的桌面
    let shatterAt = null, returnAt = null;
    const shatterStyle = scene === 'horizon' ? 1 : 0;
    window.nightwatchShatter = async encoded => {
        if (!effects) return false;
        try {
            const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
            effects.hold(await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })));
        } catch (error) { console.warn(error); return false; }
        effects.set('shatter', { t: 0, style: shatterStyle });
        effects.draw();
        return true;
    };

    function moments(time) {
        if (!effects) return;
        const { eggAt, chimeAt, ENTER, RETURN, EGGS } = NightwatchEffects;
        if (returnAt !== null) {
            const k = Math.min(1, (performance.now()/1000 - returnAt)/RETURN);
            for (const name of [...effects.playing.keys()]) if (name !== 'shatter') effects.set(name, null);
            effects.set('shatter', { t: ENTER*0.72*(1 - k)**2, style: shatterStyle });
            return;
        }
        if (shatterAt !== null) {
            const t = time - shatterAt;
            effects.set('shatter', t < ENTER ? { t: Math.max(0, t), style: shatterStyle } : null);
            if (t >= ENTER) shatterAt = null;
        }
        const quiet = stage.dark > 0 || params.get('moments') === '0', now = new Date(), chime = quiet ? null : (params.get('chime') ? (time % 16 < 13 ? time % 16 : null) : chimeAt(now));
        effects.set('chime', chime === null ? null : { t: chime, text: `${String(now.getHours()).padStart(2, '0')}:00` });
        const forced = params.get('egg'), egg = quiet || chime !== null ? null : forced ? { name: forced, elapsed: time % EGGS[forced], seed: 3 } : eggAt(seed, time, scene);
        for (const name of Object.keys(EGGS)) effects.set(name, egg?.name === name ? { t: egg.elapsed, seed: egg.seed } : null);
        const since = time - bloomAt;
        effects.set('bloom', !quiet && since < 5 ? { t: since, seed: bloomSeed } : null);
    }

    // 画质随机器能力调整：持续掉帧时先降分辨率，再降帧率
    const pace = { frames: 0, elapsed: 0, late: 0, stalls: 0, half: false };
    const rate = () => pace.half ? Math.min(engine.fps, engine.fps > 30 ? 30 : 20) : engine.fps;
    function adapt(gap) {
        // 窗口刚恢复或备料的单帧停顿不算；接连停顿说明显卡确实带不动
        pace.stalls = gap > 0.25 ? pace.stalls + 1 : 0;
        if (pace.stalls && pace.stalls < 4) return;
        pace.frames++; pace.elapsed += gap;
        if (pace.elapsed < 2) return;
        const average = pace.elapsed / pace.frames;
        pace.frames = pace.elapsed = 0;
        pace.late = average > 1.3/rate() ? pace.late + 1 : 0;
        if (pace.late < 2) return;
        pace.late = 0;
        if (engine.quality > (scene === 'rain' ? 0.62 : 0.4)) engine.resize(engine.quality * (scene === 'rain' ? 0.82 : 0.7));
        else if (!pace.half) pace.half = true;
        else if (average > 1/11) giveUp();   // 降到底仍然不流畅，换成几乎不占显卡的经典数字雨
    }

    // 与刷新同步，按时间而非绘制耗时安排下一帧，避免逐帧累积延迟。
    let last = performance.now(), next = last, painted = 0, timer, animation, busy = 0, ended = false;
    function frame(now = performance.now()) {
        if (ended) return;
        // 崩解和复原需要跟手，按 60 帧；其余时间用场景自己的帧率
        const interval = 1000 / (effects?.playing.has('shatter') ? 60 : engine ? rate() : 30);
        if (now < next - 3.5) {
            animation = requestAnimationFrame(frame);
            return;
        }
        const elapsed = Math.min(1, (now-last)/1000), time = clock();
        last = now;
        moments(time);
        if (engine && stage.dark < 1) {
            busy += (Math.min(1, working/3) - busy)*Math.min(1, elapsed*0.5);
            engine.busy = busy; engine.burst = Math.max(0, 1 - (time - bloomAt)/6);
            // 粒子散开之前场景还没露面，先从黑里浮现
            engine.visible = shatterAt === null ? 1 : Math.min(1, Math.max(0, (time - shatterAt - 0.3)/1.8));
            engine.draw(scene === 'rain' ? Math.max(0, Math.min(20, time - engine.time)) : elapsed, time);
            if (time > 6) adapt(elapsed);
        }
        if (effects) effects.draw();
        // WebGL 场景的上层只有小字和时钟，不变时每秒重画一次
        painted += elapsed;
        if (!engine || corner.fading || stage.deep || stage.dark > 0 || painted >= 1) {
            stage.draw(painted, new Date().toTimeString().slice(0,5));
            // 调暗后只留原来的低亮度时钟
            corner.info = info && NightwatchCorner.content({ ...info, now: new Date(), lang: params.get('lang') });
            if (stage.dark < 1) corner.draw(ctx, painted, 1 - stage.dark);
            painted = 0;
        }
        if (returnAt !== null && now/1000 - returnAt >= NightwatchEffects.RETURN) {
            // 桌面已拼回原样：撤掉场景，把截图淡成真正的桌面
            ended = true;
            glass.hidden = canvas.hidden = true;
            veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' });
            return;
        }
        if (stage.dark === 1) {
            if (effects?.image) effects.drop();
            timer = setTimeout(frame, 1000);
        } else {
            next = (now - next >= interval ? now : next) + interval;
            animation = requestAnimationFrame(frame);
        }
    }
    window.nightwatchPhase = phase => {
        clearTimeout(timer);
        cancelAnimationFrame(animation);
        next = performance.now();
        if (phase === 'off') {
            if (effects?.image && stage.dark === 0) {
                // 崩解途中就动了鼠标：从当前位置往回收
                const { ENTER, RETURN } = NightwatchEffects, t = shatterAt === null ? ENTER : clock() - shatterAt;
                returnAt = performance.now()/1000 - RETURN*(1 - Math.sqrt(Math.min(1, Math.max(0, t)/(ENTER*0.72))));
                shatterAt = null;
                frame();
                return;
            }
            for (const layer of [canvas, glass, veil]) {
                const opacity = getComputedStyle(layer).opacity;
                for (const animation of layer.getAnimations()) animation.cancel();
                layer.animate([{ opacity }, { opacity: 0 }], { duration: 350, fill: 'forwards' });
            }
            return;
        }
        // 所有屏幕约定同一时刻开始碎裂
        if (effects?.image && phase === 'patrol' && !stage.time) shatterAt = Math.max(clock() + 0.15, number('shatterAt', 0));
        stage.deep = phase === 'deep';
        frame();
        if (!effects?.image) fadeIn();
    };
    let shown = false;
    function fadeIn() { if (shown) return; shown = true; for (const layer of [canvas, glass]) layer.animate([{ opacity: 0 }, { opacity: 1 }], 1100); }
    window.nightwatchStage = stage;
    window.nightwatchState = () => ({ scene, time: clock(), quality: engine?.quality, half: pace.half, fps: engine ? rate() : 30, gpu: Boolean(engine), size: engine && [engine.targets[0].w, engine.targets[0].h], form: engine?.current?.name, next: engine?.next?.name, playing: effects ? [...effects.playing.keys()] : [] });
})();
