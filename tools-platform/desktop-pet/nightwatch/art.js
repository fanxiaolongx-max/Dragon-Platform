// 小龙守夜的像素素材：全部为原创角色与道具，每个字符是一个像素块，"." 为空。
(function (host) {
    'use strict';
    const mint = [0.36, 0.96, 0.82], violet = [0.53, 0.47, 1.0], cream = [0.96, 0.92, 0.84];
    const ember = [1.0, 0.45, 0.25], gold = [1.0, 0.8, 0.38];
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

    // y 向上，0 为脚底
    const parse = rows => rows.flatMap((row, r) => [...row].flatMap((ink, x) => ink === '.' ? [] : [{ x, y: rows.length - 1 - r, ink }]));

    function species(name, { cell = 5, from, to, inks = {}, body, feet, closed, sitFeet, floats = false, quips }) {
        const shut = body.map((row, i) => closed[i] ?? row), sit = sitFeet || feet[0];
        const width = body[0].length, height = body.length + feet[0].length;
        const poses = {
            stand: body.concat(feet[0]), blink: shut.concat(feet[0]), sit: body.concat(sit), sleep: shut.concat(sit),
            walk0: body.concat(feet[1]), walk1: body.concat(feet[0]), walk2: body.concat(feet[feet.length - 1]), walk3: body.concat(feet[0])
        };
        const color = p => inks[p.ink] || mix(from, to, 0.5 - 0.5 * Math.cos((p.x / width + (height - p.y) / height) / 2 * Math.PI));
        const pixels = {};
        for (const [pose, rows] of Object.entries(poses)) pixels[pose] = parse(rows).map(p => ({ ...p, color: color(p) }));
        return { name, cell, from, to, width, height, floats, quips, poses, pixels };
    }

    // 领头的小龙：金色小角、小翅膀、圆肚皮
    const dragon = species('dragon', { cell: 6, from: mint, to: violet, inks: { h: gold, w: [0.72, 0.62, 1], b: [0.8, 1, 0.92], p: [1, 0.6, 0.66] }, body: [
        '......h.....h.....',
        '......hh...hh.....',
        '.......#####......',
        '.....#########....',
        '....###########...',
        '....##.####.###...',
        '....##.####.####..',
        '....############..',
        '....p#########p...',
        '.w....#######.....',
        '.ww..#########....',
        '.www##bbbbb###....',
        '..www#bbbbb##.#...',
        '#..ww#bbbbb##.....',
        '##..##bbbbb##.....',
        '.############.....',
        '..###########.....'
    ], feet: [['....###..###......', '....####.####.....'], ['....###..###......', '....####..........'], ['....###..###......', '.........####.....']],
    closed: { 5: '....###########...' }, sitFeet: ['....#############.'], quips: [
        'while (idle) { walk(); }', 'await human.return()', 'pixels.shuffle()', '0 errors, 0 warnings', '$ tail -f /dev/null', 'O(1) memory, O(∞) patience'
    ] });

    const guests = [
    species('kapi', { from: [0.93, 0.68, 0.42], to: [0.62, 0.38, 0.3], inks: {'o': [1, 0.66, 0.2], 'g': [0.45, 0.85, 0.45], 'n': [0.4, 0.24, 0.2]}, body: [
        '...........g....',
        '..........oo....',
        '..........oo....',
        '........#....#..',
        '........#######.',
        '........##.#####',
        '...#######.#####',
        '.#############nn',
        '.#############nn',
        '################',
        '###############.',
        '##############..',
        '.#############..'
    ], feet: [['.###.##..##.##..', '.##..##..##.##..'], ['.###.##..##.##..', '..##.#...#..###.'], ['.###.##..##.##..', '.##...##..##.#..']],
    closed: {5: '........########'}, sitFeet: ['.##############.'], quips: ['情绪稳定.service: active', '// 不急，先泡会儿', 'nice -n 19 kapi', 'uptime: 佛系'] }),

    species('null', { from: [0.93, 0.95, 1], to: [0.55, 0.62, 0.95], inks: {'p': [1, 0.6, 0.72]}, body: [
        '....######....',
        '..##########..',
        '.############.',
        '.###..##..###.',
        '.###..##..###.',
        '##############',
        '##pp######pp##',
        '######..######',
        '##############',
        '##############',
        '##############'
    ], feet: [['##############', '##.####.####.#'], ['##############', '#.###.####.###'], ['##############', '####.####.####']],
    closed: {3: '.############.'}, floats: true, quips: ['typeof null // object', '我不存在，但我在', 'boo?.()', 'return nothing;'] }),

    species('bit', { from: [0.62, 0.86, 1], to: [0.3, 0.5, 0.95], inks: {'y': gold, 'e': mint}, body: [
        '......yy......',
        '......##......',
        '..##########..',
        '.############.',
        '.##........##.',
        '###.ee..ee.###',
        '###.ee..ee.###',
        '.##........##.',
        '.############.',
        '...########...',
        '.############.',
        '#.####yy####.#',
        '#.##########.#',
        '..##########..'
    ], feet: [['...###..###...', '...###..###...'], ['...###..###...', '...###........'], ['...###..###...', '........###...']],
    closed: {5: '###........###'}, quips: ['beep. 心跳正常', '0 or 1? 选奶茶', 'ping: 0.3 ms', '充电中 ▓▓▓░'] }),

    species('axo', { from: [1, 0.76, 0.66], to: [0.95, 0.45, 0.5], inks: {'f': [0.85, 0.3, 0.55], 'p': [1, 0.55, 0.5]}, body: [
        'f...............f',
        '.f..#########..f.',
        'f.f###########f.f',
        '.f#############f.',
        'f.##.#######.##.f',
        '.f##.#######.##f.',
        'f.#p####.####p#.f',
        '...####...####...',
        '.....#######.....',
        '....#########....',
        '...#.#######.#...',
        '.....#######.....'
    ], feet: [['.....##...##.....', '....###...###....'], ['.....##...##.....', '....###...##.....'], ['.....##...##.....', '.....##...###....']],
    closed: {4: 'f.#############.f'}, quips: ['regenerate(tail)', '// 掉线重连中', '咕噜噜.mp3', 'heal(1px)'] }),

    species('momo', { from: [1, 0.48, 0.46], to: [0.78, 0.25, 0.5], inks: {'w': cream, 'p': [1, 0.68, 0.6]}, body: [
        '.....######.....',
        '...###ww#####...',
        '..####ww###ww#..',
        '.#ww#######ww##.',
        '.#ww###ww######.',
        '#######ww####ww#',
        '################',
        '...wwwwwwwwww...',
        '...ww.wwww.ww...',
        '...ww.wwww.ww...',
        '...wpwwwwwwpw...',
        '...wwwwwwwwww...'
    ], feet: [['....www..www....'], ['....www.........'], ['.........www....']],
    closed: {8: '...wwwwwwwwww...'}, quips: ['spawn(spores)', '// 雨天限定', 'grow().then(nap)', '不可食用 ⚠'] }),

    species('ribbit', { from: [0.72, 0.95, 0.4], to: [0.2, 0.65, 0.45], inks: {'w': [0.9, 0.98, 0.75]}, body: [
        '..####....####..',
        '.##.###..##.###.',
        '.##.###..##.###.',
        '.##############.',
        '################',
        '################',
        '###.########.###',
        '####........####',
        '.##############.',
        '..####wwww####..',
        '..###wwwwww###..',
        '.####wwwwww####.'
    ], feet: [['###.##....##.###'], ['.##.##....##.###'], ['###.##....##.##.']],
    closed: {1: '.######..######.'}, quips: ['呱.repeat(3)', 'jump: 0x7C00', '// 等一场雨', 'git commit -m 呱'] })
    ];

    const propInks = { r: ember, y: gold, w: [1, 0.95, 0.75], b: [0.5, 0.33, 0.24], k: [0.45, 0.55, 0.66], h: [0.72, 0.82, 0.9], g: gold, c: cream };
    const prop = rows => parse(rows).map(p => ({ ...p, color: propInks[p.ink] }));
    const flame = ['......r.......', '.....rr.......', '.....ryr..r...', '...r.ryyr.....', '...rryyyrr....', '..rryywyyr....', '..ryywwwyrr...', '..ryywwwyyr...', '...ryywwyr....'];
    const logs = ['.bbb.bbbb.bbb.', '...bbbbbbbb...', '.bbbb....bbbb.'];
    const kettle = ['.......kk.......', '.....khkkkk.....', 'kk..khhkkkkk.kk.', '.kkkkhkkkkkkk..k', '..kkkkkkkkkkk..k', '....kkkkkkkkkkk.', '.....kkkkkkk....', '..bbbbbbbbbbbb..', '..bryrryyrryrb..', '...bbbbbbbbbb...', '...bb......bb...'];
    const cup = ['hhhh.', 'hhhhh', 'hhhh.', '.hh..'];
    const ball = ['.ggg.', 'gccgg', 'gcggg', 'ggggg', '.ggg.'];

    // 稳定的伪随机数，同一输入永远得到同一值
    function noise(a, b = 0) {
        let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + 1274126177 | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h = Math.imul(h ^ (h >>> 16), 2246822519);
        return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
    }
    // 火苗逐行左右摇摆，越高摆得越多
    const fires = Array.from({ length: 9 }, (_, frame) => prop(flame.map((row, r) => {
        const shift = Math.trunc((noise(frame, r >> 1) - 0.5) * 2.9 * (flame.length - r) / 6);
        return [...row].map((_, i) => (r < 2 && noise(frame, r + 20) < 0.4) ? '.' : row[i - shift] || '.').join('');
    }).concat(logs)));

    const digits = {
        '0': ['###', '#.#', '#.#', '#.#', '###'], '1': ['#', '#', '#', '#', '#'],
        '2': ['###', '..#', '###', '#..', '###'], '3': ['###', '..#', '###', '..#', '###'],
        '4': ['#.#', '#.#', '###', '..#', '..#'], '5': ['###', '#..', '###', '..#', '###'],
        '6': ['###', '#..', '###', '#.#', '###'], '7': ['###', '..#', '..#', '..#', '..#'],
        '8': ['###', '#.#', '###', '#.#', '###'], '9': ['###', '#.#', '###', '..#', '###'],
        ':': ['.', '#', '.', '#', '.']
    };
    const api = { mint, violet, cream, ember, gold, mix, noise, dragon, guests, fires, kettle: prop(kettle), cup: prop(cup), ball: prop(ball), digits };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else host.NightwatchArt = api;
})(typeof window !== 'undefined' ? window : null);
