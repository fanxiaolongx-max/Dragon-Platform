// 守夜窗口的渲染循环；阶段由主进程通过 nightwatchPhase 通知。
(() => {
    'use strict';
    const params = new URLSearchParams(location.search);
    const canvas = document.getElementById('stage');
    const scale = Math.max(1, window.devicePixelRatio || 1), width = innerWidth, height = innerHeight;
    canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
    const stage = new NightwatchStage.Stage({
        ctx: canvas.getContext('2d'), width, height, scale,
        index: Number(params.get('index')) || 0, english: params.get('lang') === 'en',
        growEvery: Number(params.get('grow')) || 45, theme: params.get('theme'),
        createCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) })
    });
    const pad = v => String(v).padStart(2, '0');
    let last = performance.now();
    window.nightwatchPhase = (phase, idle) => {
        stage.idle = idle;
        if (phase === 'off') stage.burst(); else stage.deep = phase === 'deep';
    };
    window.nightwatchStage = stage;
    const frame = () => {
        const now = performance.now(), date = new Date();
        stage.step(Math.min(0.1, (now - last) / 1000)); last = now;
        stage.draw(`${pad(date.getHours())}:${pad(date.getMinutes())}`);
        // 全黑阶段降到 15 帧；惊醒时要跟手，恢复 30 帧
        if (!stage.finished) setTimeout(frame, stage.deep && !stage.bursting ? 66 : 33);
    };
    frame();
})();
