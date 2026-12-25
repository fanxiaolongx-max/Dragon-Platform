(() => {
    'use strict';
    const params = new URLSearchParams(location.search);
    const canvas = document.getElementById('stage');
    const width = innerWidth, height = innerHeight;
    const scale = Math.min(devicePixelRatio || 1, Math.sqrt(24000000 / (width * height)), 15000 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const stage = new NightwatchStage.Stage({
        ctx: canvas.getContext('2d'), width, height, scale,
        index: Number(params.get('index')) || 0, scene: params.get('scene'), theme: params.get('theme'),
        createCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) })
    });
    // 与刷新同步，按时间而非绘制耗时安排下一帧，避免逐帧累积延迟。
    const interval = 1000 / 30;
    let last = performance.now(), next = last, timer, animation;
    function frame(now = performance.now()) {
        if (now < next - 1) {
            animation = requestAnimationFrame(frame);
            return;
        }
        stage.draw(Math.min(1, (now-last)/1000), new Date().toTimeString().slice(0,5));
        last = now;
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
            const opacity = getComputedStyle(canvas).opacity;
            for (const animation of canvas.getAnimations()) animation.cancel();
            canvas.animate([{ opacity }, { opacity: 0 }], { duration: 350, fill: 'forwards' });
            return;
        }
        stage.deep = phase === 'deep';
        frame();
    };
    window.nightwatchStage = stage;
    frame();
    canvas.animate([{ opacity: 0 }, { opacity: 1 }], 1100);
})();
