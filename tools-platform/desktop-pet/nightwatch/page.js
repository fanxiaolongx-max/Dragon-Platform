(() => {
    'use strict';
    const params = new URLSearchParams(location.search);
    const canvas = document.getElementById('stage'), glass = document.getElementById('glyphs');
    const width = innerWidth, height = innerHeight, ratio = devicePixelRatio || 1;
    const scale = Math.min(ratio, Math.sqrt(24000000 / (width * height)), 15000 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    const createStage = overlay => new NightwatchStage.Stage({
        ctx, width, height, scale, overlay,
        index: Number(params.get('index')) || 0, scene: params.get('scene'), theme: params.get('theme'),
        createCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) })
    });

    // 数字雨幻化由 WebGL 绘制；显卡不支持或中途丢失时改用经典数字雨
    let glyphs = null, stage;
    const { themes, scenes } = NightwatchArt, scene = params.get('scene');
    if (scene === 'rain' || !Object.hasOwn(scenes, scene || '')) {
        try {
            const theme = Object.hasOwn(themes, params.get('theme') || '') ? themes[params.get('theme')] : themes.ice;
            glyphs = new NightwatchGlyphs.Glyphs({ canvas: glass, width, height, theme, // 高分屏用原生分辨率，普通屏超采样到 1.5 倍
                scale: Math.min(Math.max(ratio, 1.5), Math.sqrt(8400000 / (width * height))) });
            glass.hidden = false;
            glass.addEventListener('webglcontextlost', () => { glyphs = null; glass.hidden = true; ctx.resetTransform(); const { deep, dark } = stage; stage = window.nightwatchStage = Object.assign(createStage(false), { deep, dark }); });
        } catch (error) { console.warn(error); glyphs = null; }
    }
    stage = createStage(Boolean(glyphs));

    const corner = new NightwatchCorner.Corner({ width, height });
    let info = null;
    window.nightwatchInfo = value => { info = value; };

    // 画质随机器能力调整：持续掉帧时先降分辨率，再降到 30 帧
    const pace = { frames: 0, elapsed: 0, late: 0, half: false };
    function adapt(gap) {
        if (gap > 0.25) return;   // 窗口刚恢复或备料的单帧停顿不算
        pace.frames++; pace.elapsed += gap;
        if (pace.frames < 120) return;
        const average = pace.elapsed / pace.frames;
        pace.frames = pace.elapsed = 0;
        pace.late = average > (pace.half ? 1/24 : 1/46) ? pace.late + 1 : 0;
        if (pace.late < 2) return;
        pace.late = 0;
        if (glyphs.quality > 0.62) glyphs.resize(glyphs.quality * 0.82);
        else pace.half = true;
    }

    // 与刷新同步，按时间而非绘制耗时安排下一帧，避免逐帧累积延迟。
    let last = performance.now(), next = last, painted = 0, timer, animation;
    function frame(now = performance.now()) {
        // 幻化场景约 60 帧，其余场景 30 帧；容差取半个 144Hz 刷新周期
        const interval = 1000 / (glyphs && !pace.half ? 60 : 30);
        if (now < next - 3.5) {
            animation = requestAnimationFrame(frame);
            return;
        }
        const elapsed = Math.min(1, (now-last)/1000);
        last = now;
        if (glyphs && stage.dark < 1) { glyphs.draw(Math.min(0.1, elapsed)); adapt(elapsed); }
        // 幻化场景的上层只有小字和时钟，不变时每秒重画一次
        painted += elapsed;
        if (!glyphs || corner.fading || stage.deep || stage.dark > 0 || painted >= 1) {
            stage.draw(painted, new Date().toTimeString().slice(0,5));
            // 调暗后只留原来的低亮度时钟
            corner.info = info && NightwatchCorner.content({ ...info, now: new Date(), lang: params.get('lang') });
            if (stage.dark < 1) corner.draw(ctx, painted, 1 - stage.dark);
            painted = 0;
        }
        if (stage.dark === 1) {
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
            for (const layer of [canvas, glass]) {
                const opacity = getComputedStyle(layer).opacity;
                for (const animation of layer.getAnimations()) animation.cancel();
                layer.animate([{ opacity }, { opacity: 0 }], { duration: 350, fill: 'forwards' });
            }
            return;
        }
        stage.deep = phase === 'deep';
        frame();
    };
    window.nightwatchStage = stage;
    window.nightwatchState = () => glyphs && { form: glyphs.current.name, next: glyphs.next?.name, quality: glyphs.quality, half: pace.half };
    frame();
    for (const layer of [canvas, glass]) layer.animate([{ opacity: 0 }, { opacity: 1 }], 1100);
})();
