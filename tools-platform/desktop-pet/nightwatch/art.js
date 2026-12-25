// 菜单和渲染器共用的场景、配色。保留旧版 theme 键。
(() => {
    const scenes = {
        galaxy: { zh: '星河', en: 'Milky Way' },
        orbit: { zh: '深空日出', en: 'Orbital Sunrise' },
        rain: { zh: '数字雨', en: 'Digital Rain' }
    };
    const themes = {
        ice: { zh: '冰青', en: 'Ice', sky: [45, 119, 235], dust: [255, 170, 125], rain: '#38ebc0' },
        moon: { zh: '月白', en: 'Moonlight', sky: [127, 155, 184], dust: [240, 222, 204], rain: '#bbd2e9' },
        violet: { zh: '暗紫', en: 'Violet', sky: [101, 65, 229], dust: [255, 116, 179], rain: '#b38aff' },
        amber: { zh: '琥珀', en: 'Amber', sky: [201, 68, 29], dust: [255, 201, 116], rain: '#ffb753' }
    };
    if (typeof module !== 'undefined') module.exports = { themes, scenes };
    else window.NightwatchArt = { themes, scenes };
})();
