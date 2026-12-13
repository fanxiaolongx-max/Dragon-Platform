// Safari exposes page pinch gestures separately from single-finger scrolling.
function installMotionViewport() {
    document.addEventListener('gesturestart', event => {
        if (navigator.maxTouchPoints > 0 && event.cancelable) event.preventDefault();
    }, {passive:false});
}
installMotionViewport();
