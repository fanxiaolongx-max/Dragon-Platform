/**
 * shared/toast.js - 全局消息提示组件
 */
function showToast(message, type = 'success', duration) {
    let toast = document.getElementById('globalToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'globalToast';
        toast.className = 'toast';
        document.body.appendChild(toast);
    }
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl !== document.documentElement && fsEl !== document.body) {
        fsEl.appendChild(toast);
    } else if (toast.parentElement !== document.body) {
        document.body.appendChild(toast);
    }
    const urgent = ['error', 'warning', 'warn'].includes(type);
    toast.setAttribute('role', urgent ? 'alert' : 'status');
    toast.setAttribute('aria-atomic', 'true');
    toast.innerText = message;
    toast.className = `toast toast-${type} show`;
    clearTimeout(toast._timer);
    const ms = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Number(duration) : (urgent ? 6000 : 2500);
    toast._timer = setTimeout(() => toast.classList.remove('show'), ms);
}

window.showToast = showToast;

// Short operations finish silently until their result is available. Each caller owns its timer.
window.beginOperationFeedback = function (message) {
    const started = Date.now();
    let item, tick;
    const delay = setTimeout(() => {
        let stack = document.getElementById('operationFeedback');
        if (!stack) {
            stack = document.createElement('div');
            stack.id = 'operationFeedback';
            document.body.appendChild(stack);
        }
        item = document.createElement('div');
        item.setAttribute('role', 'status');
        item.textContent = message;
        const elapsed = document.createElement('span');
        elapsed.setAttribute('aria-hidden', 'true');
        item.appendChild(elapsed);
        stack.appendChild(item);
        tick = setInterval(() => { elapsed.textContent = ' · ' + Math.floor((Date.now() - started) / 1000) + ' s'; }, 1000);
    }, 600);
    return () => {
        clearTimeout(delay);
        clearInterval(tick);
        item?.remove();
    };
};
