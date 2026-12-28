// 叠加层：桌面崩解与复原、整点报时、完成绽放和罕见彩蛋。透明 WebGL 画布，盖在任何场景之上，没有动画时不绘制。
(() => {
    'use strict';
    const ENTER = 4.2, RETURN = 0.75, CHIME = 13, EGGS = { meteors: 26, supernova: 14, dragon: 30 };

    /** 罕见彩蛋的时刻表：每分钟约 1% 概率，只由种子决定，所以每块屏幕同时发生。首分钟不出现。 */
    const SKY = new Set(['horizon', 'galaxy', 'orbit', 'aurora', 'rain', 'classic']);   // 看得到夜空的场景才有流星和超新星
    function eggAt(seed, time, scene = 'rain') {
        const minute = Math.floor(time/60);
        if (minute < 1) return null;
        const roll = salt => { let n = Math.imul((seed | 0) + minute*7919 + salt*104729, 0x9E3779B1); n = Math.imul(n ^ n >>> 15, 0x85EBCA6B); return ((n ^ n >>> 13) >>> 0)/4294967296; };
        if (roll(1) >= 0.01) return null;
        const names = SKY.has(scene) ? Object.keys(EGGS) : ['dragon'], name = names[Math.floor(roll(2)*names.length)], elapsed = time - minute*60;
        return elapsed < EGGS[name] ? { name, elapsed, seed: roll(3)*100 } : null;
    }
    /** 整点后的秒数；不在报时时段返回 null。 */
    function chimeAt(now) { const s = now.getMinutes()*60 + now.getSeconds() + now.getMilliseconds()/1000; return s < CHIME ? s : null; }

    const HEAD = `#version 300 es
precision highp float; precision highp int;
uniform vec4 uWorld; uniform vec2 uSize; uniform float uT, uSeed, uUnit; uniform vec3 uMain, uHot, uWarm;
float hash(float n) { return fract(sin(n*12.9898)*43758.5453); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = p - i; f = f*f*(3. - 2.*f); return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y); }
vec2 curl(vec2 p) { float e = .05; return vec2(noise(p + vec2(0., e)) - noise(p - vec2(0., e)), noise(p - vec2(e, 0.)) - noise(p + vec2(e, 0.)))/(2.*e); }
vec4 screen(vec2 w) { return vec4((w - uWorld.xy)/uWorld.zw*2. - 1., 0., 1.); }
`;
    const DOT_FS = `#version 300 es
precision highp float; in vec4 vTone; out vec4 color;
void main() { vec2 q = gl_PointCoord*2. - 1.; float r = dot(q, q); if (r > 1.) discard; color = vec4(vTone.rgb*(1. - r)*(1. - r)*1.6, 0.); }`;
    const SHADERS = {
        // 每颗粒子是桌面上的一小格；静止时严丝合缝拼成原图
        shatter: [HEAD + `
uniform vec2 uCells, uExtent; uniform float uCell; uniform int uStyle; out vec2 vHome; out float vRatio, vAlpha, vGlow;
void main() {
    float id = float(gl_VertexID); vec2 cell = vec2(mod(id, uCells.x), floor(id/uCells.x)); vec2 home = (cell + .5)*uCell/uSize; home.y = 1. - home.y;
    vec2 w = uWorld.xy + home*uWorld.zw; float h = hash(cell), g = noise(w*3.2 + uSeed)*.65 + noise(w*9. + uSeed)*.35, far = max(uExtent.y - uExtent.x, .01), delay, life;
    vec2 at = w; float t;
    if (uStyle == 1) {
        // 吸入：越靠近中心越早被扯走，沿螺旋坠落
        float r = length(w); delay = .15 + 1.35*sat1(r/max(abs(uExtent.x), abs(uExtent.y))) + g*.55; life = 1.75 + h*.35; t = clamp((uT - delay)/life, 0., 1.);
        float k = t*t, a = k*(2.6 + 1.8/(r + .35)), c = cos(a), s = sin(a); at = mat2(c, s, -s, c)*w*(1. - k*k*.2 - k*.8); at += curl(w*2.4 + uT*.3)*.05*t*(1. - t)*4.;
    } else {
        // 风化：裂口从左向右推进，碎屑随气流扬起
        delay = 1.45*(w.x - uExtent.x)/far + g*1.05 + h*.12; life = 1.35 + h*.45; t = clamp((uT - delay)/life, 0., 1.);
        float k = t*t; at += vec2(.95, .34)*k*(.45 + h) + curl(w*1.7 + vec2(uT*.35, 0.))*(.05*t + .40*k) + (vec2(hash(id*.31), hash(id*.73)) - .5)*k*.22;
    }
    float size = uCell*(1. - .62*t*t)*(1. + .5*smoothstep(0., .12, t)*(1. - t)); vHome = home; vAlpha = 1. - smoothstep(.55, 1., t); vGlow = smoothstep(0., .10, t)*(1. - t);
    gl_Position = screen(at); if (t >= 1.) gl_Position = vec4(2., 2., 2., 1.);
    gl_PointSize = t <= 0. ? uCell : max(1., size); vRatio = t <= 0. ? 1. : size/uCell;
}`.replace('void main', 'float sat1(float x) { return clamp(x, 0., 1.); }\nvoid main'), `#version 300 es
precision highp float; uniform sampler2D uMap; uniform vec2 uSize; uniform float uCell; uniform vec3 uMain; in vec2 vHome; in float vRatio, vAlpha, vGlow; out vec4 color;
void main() {
    vec2 q = gl_PointCoord - .5; if (vGlow > .0 && dot(q, q) > mix(.6, .25, min(1., vGlow*4.))) discard;
    vec3 c = texture(uMap, vec2(vHome.x, 1. - vHome.y) + q*uCell*vRatio/uSize).rgb; c += (uMain*.16 + c*.55)*vGlow*.6; color = vec4(c*vAlpha, vAlpha);
}`],
        // 整点：微粒从四周汇成时间，停留后散去
        chime: [HEAD + `
layout(location=0) in vec2 aAt; out vec4 vTone;
void main() {
    float id = float(gl_VertexID), h = hash(id*.37), k = hash(id*.91), order = h*.9 + .35*(aAt.x*.35 + .5), come = clamp((uT - order)/2.5, 0., 1.), go = clamp((uT - 8.6 - order*.9)/2.9, 0., 1.);
    come = 1. - pow(1. - come, 4.); vec2 c = uWorld.xy + uWorld.zw*.5, home = c + aAt*min(uWorld.w, uWorld.z*.9)*.5; float a = h*6.283 + 2.2*(1. - come); vec2 away = c + vec2(cos(a)*uWorld.z*.62, sin(a)*uWorld.w*.62)*(.5 + k);
    vec2 at = mix(away, home, come) + curl(home*2.2 + uT*.12)*(.22*(1. - come) + .55*go*go) + vec2(0., .28)*go*go + (vec2(noise(home*30. + uT*.6), noise(home*30. - uT*.6 + 7.)) - .5)*.006;
    float light = smoothstep(0., .25, come)*(1. - smoothstep(.35, 1., go))*(.30 + .6*k*k)*(.85 + .25*sin(uT*2.4 - aAt.x*3.)); vec3 tone = mix(uMain, vec3(1.), .30 + .45*step(.93, k));
    vTone = vec4(tone*light, 0.); gl_Position = screen(at); gl_PointSize = max(1.5, (1.8 + 2.2*step(.985, h) + 2.4*(1. - come))*uUnit);
}`, DOT_FS],
        // 一次任务完成：礼花般的球壳，带空气阻力和重力
        bloom: [HEAD + `out vec4 vTone;
void main() {
    float id = float(gl_VertexID), shell = floor(id/2200.), y = 1. - 2.*fract(id*.618034), a = id*2.39996, r = sqrt(1. - y*y), h = hash(id*.53); vec3 d = vec3(cos(a)*r, y, sin(a)*r);
    float t = max(0., uT - shell*.32), k = 1. - exp(-t*2.3); vec2 c = vec2((hash(uSeed + shell) - .5)*1.7, .10 + .5*(hash(uSeed + shell + 5.) - .5)); vec2 at = c + d.xy*k*(.40 + .24*hash(shell + uSeed))*(.82 + .22*h) + vec2(0., -.055*t*t) + curl(d.xy*3. + shell)*.03*t;
    float light = step(.0001, t)*exp(-t*1.15)*(.35 + 1.2*h*h)*(.75 + .35*d.z)*(.7 + .3*sin(uT*24.*h + id)); vTone = vec4(mix(shell == 1. ? uHot : uMain, vec3(1.), exp(-t*3.) + .12)*light, 0.);
    gl_Position = screen(at); gl_PointSize = max(1.5, (2.4 + 3.*exp(-t*2.))*uUnit);
}`, DOT_FS],
        meteors: [HEAD + `out vec4 vTone; out vec2 vAt; uniform vec2 uExtent;
void main() {
    float i = float(gl_InstanceID), h = hash(i + uSeed), k = hash(i*3.1 + uSeed), start = 24.*pow(h, .8), life = .7 + .8*k, t = (uT - start)/life; vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1);
    vec2 d = normalize(vec2(-1., -.46 + .10*(k - .5))), n = vec2(-d.y, d.x), from = vec2(mix(uExtent.x + .4, uExtent.y + 1.4, hash(i*7.7 + uSeed)), .55 + .65*hash(i*5.3 + uSeed)); float big = step(.86, k), l = (.40 + .5*k)*(1. + big*.7)*smoothstep(0., .35, t), wide = (.0055 + .006*big);
    vec2 at = from + d*t*life*(1.5 + k) - d*q.x*l + n*(q.y - .5)*wide*2.; vAt = vec2(q.x, q.y*2. - 1.); vTone = vec4(mix(vec3(.75, .88, 1.), uWarm + .25, k*.5)*(.55 + 1.3*big)*smoothstep(0., .12, t)*smoothstep(1., .55, t), 0.); gl_Position = t > 0. && t < 1. ? screen(at) : vec4(2., 2., 2., 1.);
}`, `#version 300 es
precision highp float; in vec4 vTone; in vec2 vAt; out vec4 color;
void main() { float w = abs(vAt.y)*(1.2 + vAt.x*2.); color = vec4(vTone.rgb*exp(-w*w*5.)*(pow(1. - vAt.x, 2.2) + 1.6*exp(-vAt.x*46.)), 0.); }`],
        supernova: [HEAD + `out vec2 vP; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1)*2. - 1., c = vec2((hash(uSeed) - .5)*2.2, .12 + .5*hash(uSeed + 1.)); vP = q*1.15; gl_Position = screen(c + vP); }`, HEAD + `in vec2 vP; out vec4 color;
void main() {
    float t = uT, r = length(vP), a = atan(vP.y, vP.x), edge = smoothstep(1.13, .7, r), flash = exp(-abs(t - 2.2)*(t < 2.2 ? 3.4 : 1.5)), seed = smoothstep(0., 2., t)*step(t, 2.2)*.5;
    vec2 k = abs(vP); float star = exp(-r*(46. - 34.*flash))*(seed + 3.4*flash) + (exp(-k.y*150.)*exp(-k.x*4.5) + exp(-k.x*150.)*exp(-k.y*6.))*(flash*1.4 + seed*.35);
    float age = max(0., t - 2.2), front = .92*(1. - exp(-age*.26)), n = noise(vec2(a*3. + 9., r*5. - age*.25) + uSeed)*.6 + noise(vP*13. + uSeed)*.4, away = r - front*(.86 + .26*n), shell = exp(-away*away*(away > 0. ? 1500. : 90.))*smoothstep(.15, .85, n)*step(.001, age);
    float fade = smoothstep(14., 8., t), core = exp(-r*r*18./(front*front + .02))*.20*step(.001, age); vec3 c = mix(uWarm, vec3(1.), .55)*star + (mix(uHot, uMain, smoothstep(-.10, .06, away))*shell*.95 + uWarm*core*n)*fade; color = vec4(c*edge, 0.);
}`],
        // 游龙横穿所有屏幕，行至中途停下，转头看一眼
        dragon: [HEAD + `
layout(location=0) in vec4 aPos; layout(location=1) in vec4 aLook; uniform vec2 uExtent; uniform float uLength; out vec4 vTone;
vec3 track(float x) { return vec3(x, .06 + .20*sin(x*2.1 + uSeed) + .06*sin(x*4.7 + 1.), .28*cos(x*1.9 + uSeed)); }
void main() {
    float side = hash(uSeed) > .5 ? 1. : -1., go = smoothstep(3., 13., uT)*.5 + smoothstep(17.5, 28., uT)*.5 + .012*sin(uT*.9), mid = .15, head = go < .5 ? mix(uExtent.x - .5, mid, go*2.) : mix(mid, uExtent.y + uLength + .5, go*2. - 1.);
    float glance = smoothstep(11.8, 13.8, uT)*smoothstep(18.6, 16.8, uT), s = aPos.x, neck = .10, x = head - s*uLength; bool front = s < neck; if (front) x = head - neck*uLength;
    vec3 c = track(x), d = normalize(track(x + .01) - c); vec3 cam = vec3(-.10, -.06, 1.); cam = normalize(cam - d*dot(cam, d)); 
    if (front) { float l = (neck - s)*uLength, bend = 1.28*glance, f = bend*min(1., l/(neck*uLength)), g = max(f, .001); vec3 forward = d; c += l*(forward*sin(g)/g + cam*(1. - cos(g))/g); d = normalize(forward*cos(f) + cam*sin(f)); }
    vec3 across = normalize(cross(d, vec3(.03, 1., .02))), up = cross(across, d); vec3 v = c + (across*aPos.y + up*aPos.z)*uLength/6.2*1.5; v.x *= side; float depth = 1. - v.z*.24;
    float alive = smoothstep(0., 2., uT)*smoothstep(30., 27.5, uT), eye = step(1.5, aLook.z)*step(aLook.x, -2.5), light = aLook.z*(.5 + .5*sin(s*26. - uT*3.)*.35 + .15*hash(float(gl_VertexID)))*(1. + .5*v.z);
    vec3 tone = mix(mix(uMain, vec3(1.), .12), mix(uHot, vec3(1.), .3), aLook.w); vTone = vec4(tone*light*alive*(1. + eye*1.2*glance)*1.55, 0.); gl_Position = screen(v.xy/depth); gl_PointSize = max(1.4, (aLook.x < -2.5 ? 7. + eye*13.*glance  : 2.7)*uUnit/depth);
}`, DOT_FS]
    };

    class Effects {
        constructor({ canvas, width, height, ratio, theme, world, extent, seed }) {
            const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
            if (!gl) throw new Error('WebGL2 unavailable');
            const scale = Math.min(ratio, Math.sqrt(3700000/(width*height))), parse = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)/255);
            Object.assign(this, { gl, canvas, world, extent, seed, scale, programs: {}, buffers: {}, playing: new Map(), image: null });
            canvas.width = Math.round(width*scale); canvas.height = Math.round(height*scale); canvas.hidden = true;
            this.colors = { uMain: parse(theme.rain), uHot: parse(theme.accent), uWarm: theme.dust.map(v => v/255) };
            this.empty = gl.createVertexArray();
        }
        program(name) { return this.programs[name] ||= window.NightwatchGpu.compile(this.gl, ...SHADERS[name]); }
        /** 交给粒子的桌面截图；只作为纹理留在显存。 */
        hold(bitmap) {
            const { gl } = this;
            this.program('shatter');
            this.image = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.image);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap); this.filter();
        }
        /** 长时间播放后桌面早已变样，放弃复原并释放显存。 */
        drop() { if (this.image) this.gl.deleteTexture(this.image); this.image = null; this.playing.delete('shatter'); }
        filter() { const { gl } = this; for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR); for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE); }
        set(name, state) { if (state) this.playing.set(name, { ...this.playing.get(name), ...state }); else this.playing.delete(name); }
        get active() { return this.playing.size > 0; }

        buffer(name, data, size, stride) {
            const { gl } = this, array = gl.createVertexArray(), buffer = gl.createBuffer(), count = data.length/(stride || size);
            gl.bindVertexArray(array); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            for (let i = 0; i < (stride ? 2 : 1); i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, (stride || size)*4, i*size*4); }
            gl.bindVertexArray(null);
            return { array, buffer, count, key: name };
        }
        /** 把文字内部均匀换成粒子坐标，高度约占画面一半。 */
        text(value) {
            const sheet = document.createElement('canvas'), w = sheet.width = 900, h = sheet.height = 340, pen = sheet.getContext('2d', { willReadFrequently: true });
            pen.font = '200 300px "Helvetica Neue", "Segoe UI Light", system-ui, sans-serif'; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.fillText(value, w/2, h/2 + 12);
            const { data } = pen.getImageData(0, 0, w, h), inside = [];
            for (let i = 3, n = 0; i < data.length; i += 4, n++) if (data[i] > 110) inside.push(n);
            const points = new Float32Array(42000*2);
            for (let i = 0; i < points.length/2 && inside.length; i++) { const n = inside[Math.floor(Math.random()*inside.length)]; points[i*2] = ((n % w) + Math.random() - w/2)/w*1.75; points[i*2+1] = -(Math.floor(n/w) + Math.random() - h/2)/w*1.75; }
            return points;
        }
        ready(name, state) {
            const key = name === 'chime' ? `chime ${state.text}` : name;
            if (this.buffers[name]?.key === key) return this.buffers[name];
            if (this.buffers[name]) { this.gl.deleteBuffer(this.buffers[name].buffer); this.gl.deleteVertexArray(this.buffers[name].array); }
            if (name === 'chime') return this.buffers[name] = this.buffer(key, this.text(state.text), 2);
            const { points } = window.NightwatchForms.build('dragon', { points: 34000, lines: 1, aspect: 1 }), slim = new Float32Array(points.length/12*8);
            for (let i = 0; i < points.length/12; i++) slim.set(points.subarray(i*12, i*12 + 8), i*8);
            return this.buffers[name] = this.buffer(key, slim, 4, 8);
        }
        draw() {
            const { gl, canvas, world, extent } = this;
            if (canvas.hidden === this.active) canvas.hidden = !this.active;
            if (!this.active || gl.isContextLost()) return;
            gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            for (const [name, state] of this.playing) {
                if (name === 'shatter' && !this.image) continue;
                const { program, at } = this.program(name), data = name === 'chime' || name === 'dragon' ? this.ready(name, state) : null;
                gl.useProgram(program); gl.uniform4fv(at.uWorld, world); gl.uniform2f(at.uSize, canvas.width, canvas.height); gl.uniform1f(at.uT, state.t); gl.uniform1f(at.uSeed, state.seed ?? this.seed % 100); gl.uniform1f(at.uUnit, canvas.height/1080);
                gl.uniform2fv(at.uExtent, extent); for (const [key, value] of Object.entries(this.colors)) gl.uniform3fv(at[key] ?? null, value);
                gl.bindVertexArray(data ? data.array : this.empty);
                if (name === 'shatter') {
                    const cell = Math.max(2, Math.round(3*this.scale)), columns = Math.ceil(canvas.width/cell), rows = Math.ceil(canvas.height/cell);
                    gl.uniform1f(at.uCell, cell); gl.uniform2f(at.uCells, columns, rows); gl.uniform1i(at.uStyle, state.style); gl.bindTexture(gl.TEXTURE_2D, this.image); gl.drawArrays(gl.POINTS, 0, columns*rows);
                } else if (name === 'meteors') gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 60);
                else if (name === 'supernova') gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                else { if (name === 'dragon') gl.uniform1f(at.uLength, Math.min(3.4, (extent[1] - extent[0])*0.8)); gl.drawArrays(gl.POINTS, 0, data ? data.count : 6600); }
            }
        }
    }
    const api = { Effects, eggAt, chimeAt, ENTER, RETURN, CHIME, EGGS };
    if (typeof module !== 'undefined') module.exports = api;
    else window.NightwatchEffects = api;
})();
