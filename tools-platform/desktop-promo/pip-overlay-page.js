'use strict';
const card = document.getElementById('card'), image = card.querySelector('img');
let start = null;
// 视图会跟着鼠标移动，所以位移用屏幕坐标计算
const send = (type, event) => window.DragonPipBridge.pointer({ type, x: start.x, y: start.y, dx: event.screenX - start.screenX, dy: event.screenY - start.screenY });
card.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const box = card.getBoundingClientRect();
    start = { x: event.clientX - box.left, y: event.clientY - box.top, screenX: event.screenX, screenY: event.screenY };
    card.setPointerCapture(event.pointerId);
    card.classList.add('is-dragging');
    send('down', event);
});
card.addEventListener('pointermove', event => { if (start) send('move', event); });
const end = type => event => { if (!start) return; send(type, event); start = null; card.classList.remove('is-dragging'); };
card.addEventListener('pointerup', end('up'));
card.addEventListener('pointercancel', end('cancel'));
// 不用 decode()：视图还没挂到窗口上时它不会返回
window.DragonPip = { paint: source => new Promise(resolve => { image.onload = image.onerror = () => resolve(); image.src = source; }) };
