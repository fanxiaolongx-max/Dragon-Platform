// 菜单和渲染器共用的场景、配色。保留旧版 theme 键。
(() => {
    const scenes = {
        horizon: { zh: '事件视界', en: 'Event Horizon' },
        galaxy: { zh: '星河', en: 'Milky Way' },
        orbit: { zh: '深空日出', en: 'Orbital Sunrise' },
        aurora: { zh: '极光雪原', en: 'Aurora' },
        clouds: { zh: '云海飞行', en: 'Above the Clouds' },
        abyss: { zh: '深海', en: 'Abyss' },
        ink: { zh: '流体墨境', en: 'Liquid Ink' },
        fractal: { zh: '分形圣殿', en: 'Fractal Temple' },
        rain: { zh: '数字雨 · 幻化', en: 'Digital Rain · Morphing' },
        classic: { zh: '经典数字雨', en: 'Classic Digital Rain' }
    };
    const themes = {
        ice: { zh: '冰青', en: 'Ice', sky: [45, 119, 235], dust: [255, 170, 125], rain: '#38ebc0', accent: '#ff3b6b' },
        moon: { zh: '月白', en: 'Moonlight', sky: [127, 155, 184], dust: [240, 222, 204], rain: '#bbd2e9', accent: '#5aa2ff' },
        violet: { zh: '暗紫', en: 'Violet', sky: [101, 65, 229], dust: [255, 116, 179], rain: '#b38aff', accent: '#ff5fb0' },
        amber: { zh: '琥珀', en: 'Amber', sky: [201, 68, 29], dust: [255, 201, 116], rain: '#ffb753', accent: '#ff5a36' }
    };
    if (typeof module !== 'undefined') module.exports = { themes, scenes };
    else window.NightwatchArt = { themes, scenes };
})();
