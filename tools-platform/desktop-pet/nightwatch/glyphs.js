// 数字雨幻化的渲染器（WebGL2）：同一批字符粒子在各形态之间重组，带景深、辉光与信号流动。
(() => {
    'use strict';
    const { build, settle, Playlist, viewOf } = window.NightwatchForms;
    const MORPH = 6.5, RAIN_POINTS = 15000;
    const CELL = 64, COLUMNS = 16;
    const KANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
    const HANZI = '龙道梦风雨生世界影时空元初玄黄星月火水光心镜夜源无永次维演算觉醒门零万亿变回林数形人之云海山天地';
    const GLYPHS = [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), ...KANA, ...HANZI];

    // 粒子与光丝共用：形变、镜头、信号脉冲
    const COMMON = `#version 300 es
precision highp float;
precision highp int;
struct Form { mat4 view; vec4 pulse; vec4 param; vec4 lens; vec3 hole; float time; float open; int mode; };
uniform Form uA, uB;
uniform vec2 uProj, uSize;
uniform float uTime;
const float TAU = 6.2831853;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
vec3 drift(vec3 p, float t) {
    return vec3(sin(p.y*2.1 + t) + sin(p.z*3.7 - t*1.3)*.5, sin(p.z*1.9 + t*1.1) + sin(p.x*3.1 + t)*.5, sin(p.x*2.3 - t*.9) + sin(p.y*3.3 + t*1.2)*.5);
}
vec3 track(float q, vec4 k) { return vec3(1.50*k.w*sin(q), .46*sin(q*2. + .7) + .16*sin(q*3. + k.x), .95*cos(q) + .25*sin(q*2. + k.x)); }
float swell(vec2 p, float t, vec4 k) {
    float h = 0., a = .085*k.y, f = 1.5; vec2 d = vec2(.35*k.z, 1.);
    for (int i = 0; i < 5; i++) { float w = sin(dot(p, d)*f + t*(.5 + f*.42) + k.x); h += a*(1. - 2.*abs(w)*abs(w)*.8); d = mat2(.76, .65, -.65, .76)*d; f *= 1.72; a *= .56; }
    return h;
}
// 把形态参数换成世界坐标；light 返回形变带来的明暗
vec3 shape(Form f, vec3 p, vec3 extra, float phase, inout float light) {
    float t = f.time;
    if (phase <= -40. && f.mode != 2) return p;
    if (f.mode == 2) {
        float q = f.param.x + t*f.param.y - p.x*f.param.z;
        vec3 c = track(q, f.param), d = normalize(track(q + .01, f.param) - c), s = normalize(cross(d, vec3(.05, 1., .02))), u = cross(s, d);
        float bank = .35*sin(q*2.);
        vec2 o = mat2(cos(bank), sin(bank), -sin(bank), cos(bank))*(p.yz*1.25);
        light *= .72 + .28*o.y/max(length(o), .001);
        return c + s*o.x + u*o.y;
    }
    if (f.mode == 3) {
        float h = swell(p.xz, t, f.param); light *= .45 + max(0., h + .06)*7.;
        return vec3(p.x, h, p.z);
    }
    if (f.mode == 4) {
        float beat = t*1.35 + extra.x*2.1, below = max(0., -p.y), s = sin(beat - below*2.2);
        float rim = smoothstep(.35, -.15, p.y);
        p.xz *= 1. - .17*s*rim*exp(-below*.7); p.y += .055*s*(1. - rim) + .05*sin(beat*.5);
        p.x += .10*sin(t*.8 - below*2.6 + extra.x)*below; p.z += .10*cos(t*.7 - below*2.2)*below;
        return p + extra;
    }
    if (f.mode == 5) {
        float layer = floor(p.z/10.), a = p.z - layer*10., r = p.x, bloom = smoothstep(layer*1.1, layer*1.1 + 9., t);
        float rest = 1.12 - layer*.36 + .05*sin(t*.55 + layer), e = mix(1.5, rest, bloom) - r*mix(.1, .34, bloom);
        float cup = p.y*p.y*(1.6 - bloom);
        vec3 out1 = vec3(cos(a), 0., sin(a)), side = vec3(-sin(a), 0., cos(a));
        return out1*(cos(e)*r - cup*sin(e)*.6 + .06) + vec3(0., sin(e)*r*.92 + cup*cos(e) - .02, 0.) + side*p.y*mix(.55, 1., bloom);
    }
    if (f.mode == 6) {
        float a = p.y + t*.62/pow(p.x, 1.5); vec3 w = vec3(cos(a)*p.x, p.z, sin(a)*p.x);
        light *= 1. + .55*cos(a)*min(1., .9/p.x);
        return w;
    }
    if (f.mode == 7) {
        // 眼球转动与眨眼
        float beat = floor(t/3.1), k = smoothstep(0., .22, t - beat*3.1);
        vec2 from = vec2(hash(beat) - .5, hash(beat + 7.) - .5), to = vec2(hash(beat + 1.) - .5, hash(beat + 8.) - .5);
        vec2 look = mix(from, to, k)*vec2(.44, .14)*smoothstep(2., 5., t);
        if (p.z > .03 || phase < 2. && p.z != .02) p.xy += look;
        float n = p.x/1.42, lid = .66*pow(max(0., 1. - n*n), .82)*f.open;
        if (p.z == .02) p.y *= f.open; else light *= smoothstep(0., .025, lid - abs(p.y));
        return p;
    }
    if (f.mode == 8) p.y *= f.open;
    return p;
}
float pulse(Form f, float phase) {
    if (f.mode == 1 || phase < 0.) return 1.;
    return f.pulse.x + f.pulse.y*exp(-fract(phase - f.time*f.pulse.z)*f.pulse.w);
}
// 引力透镜：点源在黑洞后方时按薄透镜公式外移
vec3 lens(Form f, vec3 v) {
    if (f.mode != 6 || v.z > f.hole.z) return v;
    float dl = -f.hole.z, ds = -v.z; vec2 c = f.hole.xy/dl, b = v.xy/ds - c; float r = max(length(b), 1e-4);
    return vec3((c + b/r*(r + sqrt(r*r + 4.*.30*(ds - dl)/(dl*ds)))*.5)*ds, v.z);
}
vec3 place(Form f, vec3 p, vec3 extra, float phase, inout float light) {
    if (f.mode == 6 && phase < -40.) return f.hole + p;
    return lens(f, (f.view*vec4(shape(f, p, extra, phase, light), 1.)).xyz);
}
vec4 project(vec3 v, float bias) { return vec4(v.xy*uProj, -v.z*1.002 - .06 - bias, -v.z); }
`;

    const POINT_VS = COMMON + `
layout(location=0) in vec4 aPos; layout(location=1) in vec4 aLook; layout(location=2) in vec4 aDir;
layout(location=3) in vec4 bPos; layout(location=4) in vec4 bLook; layout(location=5) in vec4 bDir;
uniform float uMorph, uGain, uUnit, uMaxPoint;
out vec3 vTone; out vec2 vTurn; out float vStretch, vLod, vSoft; flat out vec3 vGlyph;
struct Spot { vec3 v; float size, light, tint, kind; vec2 along; };
Spot spot(Form f, vec4 pos, vec4 look, vec4 dir) {
    Spot s; s.size = look.y; s.light = look.z; s.tint = look.w; s.kind = look.x; s.along = vec2(1., 0.);
    if (f.mode == 1) {
        // 雨：字符格不动，亮度自上而下流过
        float fall = f.time*dir.x + dir.w; vec3 p = pos.xyz;
        if (dir.y > .5) p.y = 2.6 - 5.2*fract(fall);
        else { float d = fract(fall - (2.6 - p.y)/5.2); s.light *= 1.05*exp(-d*7.5)*step(d, .8) + 2.6*smoothstep(.014, .008, d); }
        s.v = (f.view*vec4(p, 1.)).xyz;
    } else {
        s.light *= pulse(f, dir.w);
        s.v = place(f, pos.xyz, dir.xyz, dir.w, s.light);
        if (f.mode != 4 && dot(dir.xyz, dir.xyz) > .1) {
            float n = 1.; vec3 w = place(f, pos.xyz + dir.xyz*.02, dir.xyz, dir.w, n);
            s.along = (w.xy/-w.z - s.v.xy/-s.v.z)*-s.v.z/.02;
        }
    }
    float z = -s.v.z;
    s.light *= exp(-max(0., z - f.lens.x*.75)*f.lens.y*1.6)*smoothstep(.15, .9, z);
    return s;
}
void main() {
    float id = float(gl_VertexID), h = hash(id*.731 + .17);
    Spot a = spot(uA, aPos, aLook, aDir), s = a;
    float k = 0., rush = 0.;
    if (uMorph > 0.) {
        Spot b = spot(uB, bPos, bLook, bDir);
        float order = mix(h, clamp(bPos.w, 0., 1.), .72);
        k = clamp((uMorph*1.55 - order*.55), 0., 1.); k = k*k*k*(k*(k*6. - 15.) + 10.);
        rush = 4.*k*(1. - k);
        if (k >= .5) s = b;
        vec3 m = mix(a.v, b.v, k);
        s.v = m + drift(m*.9 + h*.35, uTime*.35)*rush*vec3(.17, .13, .17);
        s.size = mix(a.size, b.size, k); s.light = mix(a.light, b.light, k); s.tint = mix(a.tint, b.tint, k);
        s.light = mix(s.light, .10 + .55*h*h*h, rush*.7);
        if (s.kind < -2.5) s.size *= abs(1. - 2.*k);
    }
    gl_Position = project(s.v, .012);
    float z = -s.v.z;
    if (z < .1 || s.light*uGain < .004) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; return; }
    vec4 lensMix = mix(uA.lens, uB.lens, k);
    // 随机字符和光点略收小，换取更密更细的质感；成行的文字保持字距
    float px = s.size*uUnit/z*(s.kind < 0. && lensMix.w < .5 ? .84 : 1.), blur = min(abs(1./z - 1./lensMix.x)*lensMix.z*uUnit*.020, uUnit*.05), full = px, energy = 1.;
    float glyph = -1.;
    if (s.kind > -1.5) {
        float tick = floor(uTime*(.35 + 2.2*h*h) + h*40.) + (rush > .08 ? floor(uTime*9.) : 0.), g = hash(id*.37 + tick*1.71);
        glyph = s.kind >= 0. && rush < .5 ? s.kind : g < .42 ? 16. + floor(g/.42*42.) : 95. + floor((g - .42)/.58*${GLYPHS.length - 95}.);
        full = px + blur*1.6; energy = px*px/(full*full)*1.35;
        vLod = clamp(log2(max(1., blur*1.5/max(px, 1.)*${CELL}.)), 0., 3.2);
        vLod = max(vLod, log2(${CELL}./max(px, 1.)) - .6);
    } else if (s.kind > -2.5) { full = max(px, 1.6) + blur*1.3; energy = min(1., px*px/(full*full)*1.7); }
    else { glyph = -2.; full = px*4.6; energy = 1.*(.78 + .22*sin(uTime*(1. + 2.*h) + h*40.)); }
    if (full < 1.5) { energy *= full*full/2.25; full = 1.5; }
    if (full > uMaxPoint) full = uMaxPoint;
    float reach = length(s.along);
    vTurn = reach > .01 && rush < .4 ? s.along/reach : vec2(1., 0.); vStretch = clamp(reach, .18, 1.);
    vSoft = full/max(px, 1.);
    vTone = vec3(s.light*uGain*energy, s.tint, rush); vGlyph = vec3(glyph, h, 0.);
    gl_PointSize = full;
}`;

    const TONE = `
uniform vec3 uMain, uDeep, uHot;
vec3 tone(float light, float tint) {
    vec3 c = mix(uDeep, uMain, smoothstep(.05, .7, light))*light;
    c += (vec3(.86, 1., .97) - uMain*.4)*max(0., light - .85)*.9;
    return mix(c, uHot*light*1.25 + max(0., light - 1.)*.6, tint);
}`;
    const POINT_FS = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec3 vTone; in vec2 vTurn; in float vStretch, vLod, vSoft; flat in vec3 vGlyph;
out vec4 color;
${TONE}
void main() {
    vec2 q = gl_PointCoord - .5; float a;
    if (vGlyph.x >= 0.) {
        q = vec2(q.x*vTurn.x - q.y*vTurn.y, q.x*vTurn.y + q.y*vTurn.x); q.x /= vStretch; q *= vSoft;
        if (max(abs(q.x), abs(q.y)) > .5) discard;
        vec2 cell = vec2(mod(vGlyph.x, ${COLUMNS}.), floor(vGlyph.x/${COLUMNS}.));
        a = textureLod(uAtlas, (cell + q + .5)/vec2(${COLUMNS}., ${Math.ceil(GLYPHS.length/COLUMNS)}.), vLod).r;
        a *= smoothstep(.5, .40, max(abs(q.x), abs(q.y)));
        // 虚化到一定程度换成圆形光斑，避免放大后的低清字形露出方格
        a = mix(a, .55*exp(-dot(q, q)*16.)*smoothstep(.5, .3, length(q)), smoothstep(1.4, 2.4, vLod)*smoothstep(1.15, 1.5, vSoft));
    } else if (vGlyph.x > -1.5) { float r = dot(q, q)*4.; if (r > 1.) discard; a = (1. - r)*(1. - r)*1.5; }
    else {
        // 星芒：核心加横向长、纵向短的衍射线
        vec2 p = abs(q)*2.; float r = length(p); if (r > 1.) discard;
        a = exp(-r*r*110.)*2.4 + .20*exp(-r*7.) + .95*exp(-p.y*90.)*pow(1. - p.x, 2.4) + .40*exp(-p.x*110.)*pow(max(0., 1. - p.y*2.), 2.);
        a *= 1. - r;
    }
    color = vec4(tone(vTone.x, vTone.y)*a, 1.);
}`;

    const LINE_VS = COMMON + `
layout(location=0) in vec4 aFrom; layout(location=1) in vec4 aTo; layout(location=2) in vec4 aLook;
uniform float uReveal, uFade, uPixel;
out vec3 vTone; out float vEdge;
void main() {
    float end = float(gl_VertexID & 1), side = float(gl_VertexID >> 1)*2. - 1., la = 1., lb = 1.;
    vec3 a = place(uA, aFrom.xyz, vec3(0.), aLook.w < -40. ? aLook.w : aFrom.w + aLook.w, la), b = place(uA, aTo.xyz, vec3(0.), aLook.w < -40. ? aLook.w : aTo.w + aLook.w, lb);
    // 退场时整条光丝随流场飘散
    float gone = 1. - uFade;
    a += drift(a*.9, uTime*.35)*gone*gone*.35; b += drift(b*.9, uTime*.35)*gone*gone*.35;
    if (a.z > -.1 && b.z > -.1) { gl_Position = vec4(2., 2., 2., 1.); return; }
    if (a.z > -.1) a = mix(a, b, (a.z + .1)/(a.z - b.z)); if (b.z > -.1) b = mix(b, a, (b.z + .1)/(b.z - a.z));
    vec4 pa = project(a, .010), pb = project(b, .010);
    vec2 dir = (pb.xy/pb.w - pa.xy/pa.w)*uSize; dir = length(dir) > .001 ? normalize(dir) : vec2(1., 0.);
    vec4 p = end < .5 ? pa : pb; float z = p.w, u = end < .5 ? aFrom.w : aTo.w;
    float width = max(1.3, aLook.x*uPixel*clamp(uA.lens.x/z, .6, 2.2)), blur = min(9., abs(1./z - 1./uA.lens.x)*uA.lens.z*uPixel*5.);
    p.xy += vec2(-dir.y, dir.x)*side*(width + blur + 1.)/uSize*p.w;
    gl_Position = p; vEdge = side;
    float shown = smoothstep(0., .06, uReveal*1.12 - u), tip = shown*exp(-max(0., uReveal*1.12 - u)*22.)*step(uReveal, .999);
    float light = aLook.y*pulse(uA, aLook.w < -40. ? -1. : u + aLook.w)*(end < .5 ? la : lb);
    light *= exp(-max(0., z - uA.lens.x*.75)*uA.lens.y*1.6)*smoothstep(.1, .5, z)*width/(width + blur);
    vTone = vec3((light*shown + tip*.8*aLook.y)*uFade*uFade, aLook.z, 0.);
}`;
    const LINE_FS = `#version 300 es
precision highp float;
in vec3 vTone; in float vEdge; out vec4 color;
${TONE}
void main() { float e = 1. - abs(vEdge); color = vec4(tone(vTone.x, vTone.y)*smoothstep(0., .8, e), 1.); }`;

    // 背景雾光；实体表面用同一函数融进雾里
    const HAZE = `
uniform vec3 uMain; uniform vec4 uHaze; uniform vec2 uSize; uniform float uTime;
vec3 haze(vec2 at) {
    vec2 q = (at/uSize - .5)*vec2(uSize.x/uSize.y, 1.);
    float g = exp(-dot(q - uHaze.yz, q - uHaze.yz)*2.4) + .25*exp(-pow(abs(q.y - uHaze.z)*3.2, 2.));
    g *= .9 + .1*sin(q.x*3. + uTime*.13)*sin(q.y*2.6 - uTime*.1);
    return vec3(.0015, .0042, .0050) + mix(uMain, vec3(uMain.y)*.3, .15)*vec3(.55, .8, .8)*uHaze.x*.30*g;
}`;
    const HAZE_FS = `#version 300 es
precision highp float; out vec4 color; ${HAZE}
void main() { color = vec4(haze(gl_FragCoord.xy), 1.); }`;
    const SOLID_VS = COMMON + `
layout(location=0) in vec4 aPlace; layout(location=1) in vec4 aBody;
out float vFar; out float vHeight; out float vTint;
void main() {
    int i = gl_VertexID, f = i/6, c = i - f*6; vec2 q = vec2(c == 1 || c == 2 || c == 4 ? 1. : 0., c == 2 || c == 4 || c == 5 ? 1. : 0.) - .5;
    vec3 p = f == 0 ? vec3(q.x, .5, q.y) : f == 1 ? vec3(q.x, q.y, .5) : f == 2 ? vec3(q.x, q.y, -.5) : f == 3 ? vec3(.5, q.y, q.x) : vec3(-.5, q.y, q.x);
    p = p*vec3(aPlace.z, aBody.x*uA.open, aPlace.w) + vec3(aPlace.x, aBody.x*uA.open*.5, aPlace.y);
    vec3 v = (uA.view*vec4(p, 1.)).xyz; gl_Position = project(v, 0.); vFar = -v.z; vHeight = p.y; vTint = aBody.z*uA.open;
}`;
    const SOLID_FS = `#version 300 es
precision highp float; in float vFar; in float vHeight; in float vTint; out vec4 color; uniform vec3 uHot; ${HAZE}
void main() { vec3 h = haze(gl_FragCoord.xy); float d = 1. - exp(-vFar*.16); color = vec4(mix(h*.18 + mix(vec3(0.), uHot*.05, vTint), h, clamp(d, 0., 1.)), 1.); }`;
    const BALL_VS = COMMON + `
uniform float uBall; out vec2 vAt; out float vFar;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1)*2. - 1.; vec3 c = uA.view[3].xyz; vec3 n = normalize(-c), r = normalize(cross(vec3(0., 1., 0.), n)), u = cross(n, r); vAt = q; float d = length(c), grow = uBall*d/sqrt(max(.01, d*d - uBall*uBall)); gl_Position = project(c + (r*q.x + u*q.y)*grow, 0.); }`;
    const BALL_FS = `#version 300 es
precision highp float; in vec2 vAt; out vec4 color; ${HAZE}
void main() { float r = dot(vAt, vAt); if (r > 1.) discard; color = vec4(haze(gl_FragCoord.xy)*.35 + uMain*.05*pow(r, 5.), 1.); }`;

    const SCREEN_VS = `#version 300 es
out vec2 vUv; void main() { vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(vUv*2. - 1., 0., 1.); }`;
    const DOWN_FS = `#version 300 es
precision highp float; uniform sampler2D uMap; uniform vec2 uStep; uniform float uFirst; in vec2 vUv; out vec4 color;
vec3 take(vec2 o) { vec3 c = min(textureLod(uMap, vUv + o*uStep, 0.).rgb, vec3(12.)); return uFirst > .5 ? c/(1. + max(c.r, max(c.g, c.b))*.35) : c; }
void main() { vec3 c = take(vec2(0.))*.25; c += (take(vec2(-1.)) + take(vec2(1.)) + take(vec2(-1., 1.)) + take(vec2(1., -1.)))*.125;
 c += (take(vec2(-2., 0.)) + take(vec2(2., 0.)) + take(vec2(0., 2.)) + take(vec2(0., -2.)))*.0625; color = vec4(c, 1.); }`;
    const UP_FS = `#version 300 es
precision highp float; uniform sampler2D uMap; uniform vec2 uStep; in vec2 vUv; out vec4 color;
void main() { vec3 c = textureLod(uMap, vUv, 0.).rgb*4.; for (int i = 0; i < 4; i++) { float s = i < 2 ? -1. : 1., t = (i & 1) == 0 ? -1. : 1.; c += textureLod(uMap, vUv + vec2(s, t)*uStep, 0.).rgb; c += 2.*textureLod(uMap, vUv + (i < 2 ? vec2(t, 0.) : vec2(0., t))*uStep, 0.).rgb; } color = vec4(c/16., 1.); }`;
    const FINAL_FS = `#version 300 es
precision highp float; uniform sampler2D uMap, uBloom; uniform vec2 uSize; uniform float uTime, uVisible, uGlitch; in vec2 vUv; out vec4 color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)))*43758.5453); }
void main() {
    vec2 uv = vUv;
    if (uGlitch > 0.) { float row = floor(uv.y*46.), beat = floor(uTime*18.), n = hash(vec2(row, beat)); if (n > .86) uv.x += (hash(vec2(beat, row)) - .5)*.05*uGlitch; }
    vec2 off = (uv - .5)*dot(uv - .5, uv - .5)*(.006 + .03*uGlitch);
    vec3 c = vec3(texture(uMap, uv + off).r, texture(uMap, uv).g, texture(uMap, uv - off).b);
    c += texture(uBloom, uv).rgb*1.25;
    vec2 q = uv - .5; c *= 1. - dot(q, q)*.85;
    c = 1. - exp(-c*1.55); c = mix(c, c*c*(3. - 2.*c), .30);
    c += (hash(gl_FragCoord.xy + fract(uTime)*61.) - .5)*.011;
    color = vec4(max(c, 0.)*uVisible, 1.);
}`;

    const ease = x => { x = Math.max(0, Math.min(1, x)); return x*x*(3 - 2*x); };
    const rgb = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16)/255)**2.0);

    class Glyphs {
        /** 不支持 WebGL2 或浮点渲染时抛错，由页面改用经典数字雨。 */
        constructor({ canvas, width, height, scale, theme, random = Math.random, first = null }) {
            const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
            if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 unavailable');
            Object.assign(this, { gl, canvas, width, height, random, first, time: 0, visible: 1, playlist: new Playlist(random), glitch: 0 });
            this.base = scale; this.points = 72000;
            this.main = rgb(theme.rain); { const y = (this.main[0] + this.main[1]*2 + this.main[2])/4; this.main = this.main.map(v => (v + (y - v)*0.10)*0.92); } this.deep = this.main.map(v => 0.6*v**1.25); this.hot = rgb(theme.accent);
            this.source = [POINT_VS, LINE_VS, POINT_FS, FINAL_FS].join('\n');
            this.programs = { point: this.program(POINT_VS, POINT_FS), line: this.program(LINE_VS, LINE_FS), haze: this.program(SCREEN_VS, HAZE_FS), solid: this.program(SOLID_VS, SOLID_FS), ball: this.program(BALL_VS, BALL_FS), down: this.program(SCREEN_VS, DOWN_FS), up: this.program(SCREEN_VS, UP_FS), final: this.program(SCREEN_VS, FINAL_FS) };
            this.maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
            this.empty = gl.createVertexArray();
            this.atlas();
            this.resize(1);
            const rain = settle(build('rain', { backdrop: true, points: RAIN_POINTS, aspect: width/height, random }));
            this.rain = this.upload(rain); this.rain.pair = this.pair(this.rain, this.rain);
            this.current = this.make(this.first || this.playlist.next());
            this.current.pair = this.pair(this.current, this.current);
            if (!first) this.current.hold = 9;   // 开场的雨只作引子
            this.next = null; this.draft = null; this.morph = 0;
        }
        program(vertex, fragment) {
            const { gl } = this, program = gl.createProgram();
            for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
                const shader = gl.createShader(type); gl.shaderSource(shader, text); gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
                gl.attachShader(program, shader);
            }
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
            const at = {};
            for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(program, i); at[name] = gl.getUniformLocation(program, name); }
            return { program, at };
        }
        atlas() {
            const { gl } = this, rows = Math.ceil(GLYPHS.length/COLUMNS), sheet = document.createElement('canvas');
            sheet.width = COLUMNS*CELL; sheet.height = rows*CELL;
            const pen = sheet.getContext('2d', { willReadFrequently: true });
            pen.fillStyle = '#000'; pen.fillRect(0, 0, sheet.width, sheet.height);
            pen.fillStyle = '#fff'; pen.textAlign = 'center'; pen.textBaseline = 'middle';
            GLYPHS.forEach((glyph, i) => { pen.font = i < 95 ? `500 ${CELL*0.74}px Menlo, Consolas, monospace` : `400 ${CELL*0.70}px "PingFang SC", "Hiragino Sans", "Microsoft YaHei", sans-serif`; pen.fillText(glyph, (i%COLUMNS + 0.5)*CELL, (Math.floor(i/COLUMNS) + 0.53)*CELL); });
            this.glyphs = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, this.glyphs);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, sheet);
            gl.generateMipmap(gl.TEXTURE_2D);
            this.wrap(gl.LINEAR_MIPMAP_LINEAR);
        }
        wrap(minify) { const { gl } = this; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minify); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE); }
        target(w, h, depth) {
            const { gl } = this, map = gl.createTexture(), frame = gl.createFramebuffer();
            gl.bindTexture(gl.TEXTURE_2D, map); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R11F_G11F_B10F, w, h); this.wrap(gl.LINEAR);
            gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
            let buffer = null;
            if (depth) { buffer = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, buffer); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer); }
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error('HDR target unavailable');
            return { w, h, map, frame, buffer };
        }
        /** 按画质系数重建画布与缓冲。 */
        resize(quality) {
            const { gl } = this;
            for (const t of this.targets || []) { gl.deleteTexture(t.map); gl.deleteFramebuffer(t.frame); if (t.buffer) gl.deleteRenderbuffer(t.buffer); }
            this.quality = quality; this.scale = this.base*quality;
            const w = this.canvas.width = Math.round(this.width*this.scale), h = this.canvas.height = Math.round(this.height*this.scale);
            this.targets = [this.target(w, h, true)];
            for (let i = 1; i <= 6; i++) this.targets.push(this.target(Math.max(2, w >> i), Math.max(2, h >> i)));
        }
        upload(form) {
            const { gl } = this, buffer = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
            const slot = { ...form, count: form.points.length/12, lineCount: form.lines.length/12, boxCount: form.boxes.length/8, pointBuffer: buffer(form.points), lineArray: gl.createVertexArray(), boxArray: gl.createVertexArray() };
            slot.lineBuffer = buffer(form.lines); gl.bindVertexArray(slot.lineArray); this.attributes(slot.lineBuffer, 0, 3, 48, 1);
            slot.boxBuffer = buffer(form.boxes); gl.bindVertexArray(slot.boxArray); this.attributes(slot.boxBuffer, 0, 2, 32, 1);
            gl.bindVertexArray(null);
            slot.points = slot.lines = slot.boxes = null; slot.time = 0;
            return slot;
        }
        attributes(buffer, start, n, stride, divisor) { const { gl } = this; gl.bindBuffer(gl.ARRAY_BUFFER, buffer); for (let i = 0; i < n; i++) { gl.enableVertexAttribArray(start + i); gl.vertexAttribPointer(start + i, 4, gl.FLOAT, false, stride, i*16); gl.vertexAttribDivisor(start + i, divisor); } }
        pair(a, b) { const { gl } = this, array = gl.createVertexArray(); gl.bindVertexArray(array); this.attributes(a.pointBuffer, 0, 3, 48, 0); this.attributes(b.pointBuffer, 3, 3, 48, 0); gl.bindVertexArray(null); return array; }
        plan(name) { return build(name, { points: this.points, aspect: this.width/this.height, source: this.source, random: this.random }); }
        make(name) { return this.upload(settle(this.plan(name))); }
        /** 下一形态分三帧备好：生成、排序、上传。 */
        prepare() {
            if (!this.draft) this.draft = this.plan(this.playlist.next());
            else if (!this.draft.settled) { settle(this.draft); this.draft.settled = true; }
            else { this.next = this.upload(this.draft); this.next.pair = this.pair(this.current, this.next); this.surge = this.random() < 0.4; this.draft = null; }
        }
        free(slot) { const { gl } = this; for (const b of [slot.pointBuffer, slot.lineBuffer, slot.boxBuffer]) gl.deleteBuffer(b); for (const a of [slot.lineArray, slot.boxArray, slot.pair]) if (a) gl.deleteVertexArray(a); }

        /** 推进时间：停留 → 提前备好下一形态 → 变形 → 交接。 */
        advance(dt) {
            this.time += dt; this.current.time += dt;
            const hold = this.hold ?? this.current.hold;
            if (!this.next && this.current.time > hold - 3) this.prepare();
            if (this.next && this.current.time > hold) {
                this.next.time += dt; this.morph = Math.min(1, this.next.time/MORPH);
                this.glitch = this.surge ? Math.max(0, 1 - Math.abs(this.next.time - 1.1)/0.28) : 0;
                if (this.morph >= 1) { const old = this.current; this.current = this.next; this.free(old); this.gl.deleteVertexArray(this.current.pair); this.current.pair = this.pair(this.current, this.current); this.next = null; this.morph = 0; this.glitch = 0; }
            }
        }
        form(at, prefix, slot, view, open) {
            const { gl } = this, u = name => at[`${prefix}.${name}`];
            gl.uniformMatrix4fv(u('view'), false, view); gl.uniform4fv(u('pulse'), slot.pulse); gl.uniform4fv(u('param'), [...slot.param, 0, 0, 0, 0].slice(0, 4));
            gl.uniform4f(u('lens'), slot.focus, slot.fog, slot.blur, slot.mode === 1 ? 1 : 0); gl.uniform3f(u('hole'), view[12], view[13], view[14]);
            gl.uniform1f(u('time'), slot.time); gl.uniform1f(u('open'), open); gl.uniform1i(u('mode'), slot.mode);
        }
        use(name) {
            const { gl } = this, p = this.programs[name]; gl.useProgram(p.program);
            const [first] = this.targets, at = p.at;
            gl.uniform2f(at.uSize, first.w, first.h); gl.uniform1f(at.uTime, this.time % 3600);
            gl.uniform3fv(at.uMain, this.main); gl.uniform3fv(at.uDeep, this.deep); gl.uniform3fv(at.uHot, this.hot);
            gl.uniform2fv(at.uProj, this.proj); gl.uniform4fv(at.uHaze, this.haze);
            return at;
        }
        open(slot, leaving) {
            if (slot.mode === 8) return ease(slot.time/MORPH*1.1 - 0.1)*(leaving ? 1 - ease(this.morph*1.8) : 1);
            if (slot.mode !== 7) return 1;
            // 眨眼：醒来时缓缓睁开，之后不定时合上一瞬
            const cycle = slot.time % 7.3, blink = Math.min(1, Math.abs(cycle - 6.6)/0.17);
            return ease((slot.time - 1.2)/5)*(0.04 + 0.96*ease(blink));
        }
        draw(dt) {
            this.advance(dt);
            const { gl, current: a, next, morph } = this, [hdr, ...mips] = this.targets, aspect = this.width/this.height;
            const lens = 1/(0.41/Math.max(0.60, Math.min(1, aspect))), k = ease(morph), mix = (x, y) => x + (y - x)*k, b = morph ? next : a;
            this.proj = [lens/aspect, lens];
            this.haze = [mix(a.haze, b.haze), 0.16*Math.sin(this.time*0.05)*aspect, 0.04 + 0.08*Math.sin(this.time*0.07), 0];
            const viewA = viewOf(a, a.time), viewB = morph ? viewOf(next, next.time) : viewA, openA = this.open(a, true), openB = morph ? this.open(next, false) : openA;
            gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.frame); gl.viewport(0, 0, hdr.w, hdr.h);
            gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
            gl.bindVertexArray(this.empty); this.use('haze'); gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
            for (const [slot, view, open, amount] of [[a, viewA, openA, 1 - ease(morph*1.6)], ...(morph ? [[next, viewB, openB, ease(morph*1.6 - 0.6)]] : [])]) {
                if (slot.boxCount && open > 0.01) { const at = this.use('solid'); this.form(at, 'uA', slot, view, open); gl.bindVertexArray(slot.boxArray); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, slot.boxCount); }
                if (slot.solidSphere && amount > 0.02) { const at = this.use('ball'); this.form(at, 'uA', slot, view, open); gl.uniform1f(at.uBall, slot.solidSphere*amount); gl.bindVertexArray(this.empty); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
            }
            gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
            // 光丝：新形态沿走向生长，旧形态飘散
            const line = this.use('line'); gl.uniform1f(line.uPixel, this.scale);
            for (const [slot, view, open, fade] of [[a, viewA, openA, 1 - ease(morph*2.2)], ...(morph ? [[next, viewB, openB, 1]] : [])]) {
                if (!slot.lineCount || fade <= 0) continue;
                this.form(line, 'uA', slot, view, open);
                gl.uniform1f(line.uReveal, slot.name === this.first ? 1 : ease((slot.time - 2.2)/(slot.slow ? 8 : 5))); gl.uniform1f(line.uFade, fade);
                gl.bindVertexArray(slot.lineArray); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, slot.lineCount);
            }
            const point = this.use('point');
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.glyphs); gl.uniform1i(point.uAtlas, 0);
            gl.uniform1f(point.uUnit, lens*hdr.h/2); gl.uniform1f(point.uMaxPoint, Math.min(this.maxPoint, hdr.h*0.35));
            const ambient = mix(a.ambient, b.ambient);
            if (ambient > 0.01) {
                this.rain.time = this.time*0.8; const view = viewOf(this.rain, this.time);
                gl.uniform1f(point.uMorph, 0); gl.uniform1f(point.uGain, ambient);
                this.form(point, 'uA', this.rain, view, 1); this.form(point, 'uB', this.rain, view, 1);
                gl.bindVertexArray(this.rain.pair); gl.drawArrays(gl.POINTS, 0, this.rain.count);
            }
            gl.uniform1f(point.uMorph, morph); gl.uniform1f(point.uGain, 1);
            this.form(point, 'uA', a, viewA, openA); this.form(point, 'uB', b, viewB, openB);
            gl.bindVertexArray(morph ? next.pair : a.pair); gl.drawArrays(gl.POINTS, 0, a.count);
            // 多级辉光
            gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.empty);
            const down = this.use('down'); let source = hdr;
            gl.uniform1i(down.uMap, 0);
            mips.forEach((mip, i) => { gl.uniform1f(down.uFirst, i ? 0 : 1); gl.uniform2f(down.uStep, 1/source.w, 1/source.h); this.pass(source, mip); source = mip; });
            const up = this.use('up'); gl.uniform1i(up.uMap, 0); gl.enable(gl.BLEND); gl.blendColor(0.62, 0.62, 0.62, 1); gl.blendFunc(gl.ONE, gl.CONSTANT_COLOR);
            for (let i = mips.length - 1; i > 0; i--) { gl.uniform2f(up.uStep, 1/mips[i].w, 1/mips[i].h); gl.blendColor(0.55, 0.55, 0.55, 1); gl.blendFunc(gl.CONSTANT_COLOR, gl.CONSTANT_COLOR); this.pass(mips[i], mips[i-1]); }
            gl.disable(gl.BLEND);
            const final = this.use('final'); gl.uniform1i(final.uMap, 0); gl.uniform1i(final.uBloom, 1); gl.uniform1f(final.uVisible, this.visible); gl.uniform1f(final.uGlitch, this.glitch);
            gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mips[0].map); gl.activeTexture(gl.TEXTURE0);
            this.pass(hdr, { frame: null, w: hdr.w, h: hdr.h });
        }
        pass(from, to) { const { gl } = this; gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame); gl.viewport(0, 0, to.w, to.h); gl.bindTexture(gl.TEXTURE_2D, from.map); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    }
    window.NightwatchGlyphs = { Glyphs, MORPH };
})();
