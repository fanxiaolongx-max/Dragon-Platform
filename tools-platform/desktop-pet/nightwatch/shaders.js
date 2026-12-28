// 实景场景的片元着色器。每个场景只实现 scene(p)：p 是世界坐标，主屏高度对应 -1 到 1，
// 多块屏幕各取同一世界的一部分，时间和随机种子一致，所以画面能跨屏连续。
(() => {
    'use strict';
    // fps 为帧率上限；mega 是所有屏幕合计的绘制像素（百万）；smooth 为与上一帧混合的比例，用来压掉体积渲染的噪点
    const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
uniform sampler3D uNoise; uniform vec4 uWorld; uniform vec2 uSize, uExtent; uniform vec3 uSky, uDust, uMain, uHot;
uniform float uTime, uSeed, uHour, uBusy, uBurst, uFrame;
in vec2 vUv; out vec4 color;
const float PI = 3.14159265, TAU = 6.2831853;
#define sat(x) clamp(x, 0., 1.)
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float hash(float n) { return fract(sin(n*12.9898)*43758.5453); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
vec3 hash3(vec3 p) { p = fract(p*vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx)*p.zyx); }
vec4 noise4(vec3 p) { vec3 i = floor(p), f = p - i; f = f*f*(3. - 2.*f); return textureLod(uNoise, (i + f + .5)/64., 0.); }
float noise(vec3 p) { return noise4(p).r; }
const mat3 TURN = mat3(0., .8, .6, -.8, .36, -.48, -.6, -.48, .64);
float fbm(vec3 p, int n) { float s = 0., a = .5; for (int i = 0; i < n; i++) { s += a*noise(p); p = TURN*p*2.03 + 7.1; a *= .5; } return s/(1. - a*2. + .0001); }
float dither() { return fract(52.9829189*fract(dot(gl_FragCoord.xy + 5.588238*mod(uFrame, 32.), vec2(.06711056, .00583715)))); }
// 横向按角度展开：多屏很宽时两侧不会被拉长
vec3 ray(vec2 p, float zoom) { float a = p.x*zoom; return normalize(vec3(sin(a), p.y*zoom, cos(a))); }
vec3 warm(vec3 c, float k) { return pow(max(c, 0.), vec3(k)); }
vec3 starfield(vec3 d, float density) {
    vec3 sum = vec3(0.); float pixel = uWorld.w/uSize.y*.5;
    for (int k = 0; k < 3; k++) {
        float n = 34. + 38.*float(k); vec3 q = d*n, id = floor(q), h = hash3(id + float(k)*71.);
        if (h.x > density) continue;
        vec3 c = id + .5 + (hash3(id + 19.) - .5)*.7; float r = length(cross(normalize(c), d))*n, w = max(.035, pixel*n*.55);
        float mag = pow(h.y, 9.)*7. + .16, twinkle = .8 + .2*sin(uTime*(1. + 3.*h.z) + h.x*400.);
        sum += mix(vec3(1., .74, .5), vec3(.6, .78, 1.), h.z)*mag*twinkle*exp(-r*r/(w*w))*min(1., .0016/(w*w) + .25);
    }
    return sum;
}
`;
    const MAIN = `
void main() { vec2 p = uWorld.xy + vUv*uWorld.zw; vec3 c = scene(p); color = vec4(min(max(c, 0.), vec3(60.)), 1.); }`;

    const list = {
        // 事件视界：逐像素积分光线轨迹，吸积盘和星空的弯曲都由此而来
        horizon: { fps: 30, mega: 2.4, bloom: 1.0, body: `
vec3 sky(vec3 d) {
    float band = exp(-pow(dot(d, normalize(vec3(.25, .85, -.3)))*3.2, 2.)), n = fbm(d*4. + uSeed, 4), m = fbm(d*9. + 3., 3);
    vec3 c = starfield(d, .30 + .25*band);
    return c*.9 + (uSky*.10*n + uDust*.06*m)*band*smoothstep(.3, .75, n)*.55;
}
vec4 disk(vec3 at, vec3 dir) {
    float r = length(at.xz); if (r < 2.5 || r > 11.5) return vec4(0.);
    float speed = 2.1/pow(r, 1.5), a = atan(at.z, at.x), n = 0., span = 16.;
    // 内外圈转速不同，两套相位交替淡入，条纹不会越缠越密
    for (int i = 0; i < 2; i++) {
        float t = mod(uTime + float(i)*span*.5, span), w = 1. - abs(t/span*2. - 1.), b = a + speed*(t - span*.5) + float(i)*2.4;
        vec3 q = vec3(cos(b)*r*.55, sin(b)*r*.55, r*2.3);
        float streak = fbm(q*vec3(.75, .75, 2.4) + float(i)*17., 5), wisp = fbm(q*vec3(1.6, 1.6, 6.) + 9., 3);
        n += w*(smoothstep(.22, .82, streak)*.75 + .55*smoothstep(.35, .8, wisp)*streak);
    }
    float edge = smoothstep(2.5, 3.1, r)*smoothstep(11.5, 6.5, r), heat = pow(3./r, 1.65);
    vec3 v = normalize(vec3(-at.z, 0., at.x))*sqrt(.5/max(r - 1., .5));
    float beam = pow(1./max(.35, 1. + dot(v, dir)*1.15), 3.);
    float flare = uBurst*2.5*exp(-pow((r - 3. - (1. - uBurst)*9.)*1.3, 2.));
    vec3 tone = mix(warm(uDust, 3.2)*vec3(1.2, .9, .7), mix(warm(uDust, 1.3), vec3(1., .97, .93), .55), sat(heat*1.15*beam*.75));
    float light = heat*(.25 + 2.4*n*n)*beam*edge*(2.6 + 1.6*uBusy) + flare*edge;
    return vec4(tone*light, sat((.35 + n)*1.25)*edge*.93);
}
vec3 scene(vec2 p) {
    float t = uTime*.035 + uSeed, wide = smoothstep(4., 7., uExtent.y - uExtent.x), near = mix(15.5 + 4.5*sin(uTime*.021 + 1.2), 11.2 + 1.2*sin(uTime*.021 + 1.2), wide), lift = .105 + .085*sin(uTime*.047), roll = .20 + .10*sin(uTime*.031);
    p = rot(roll)*p;
    vec3 eye = vec3(sin(t)*cos(lift), sin(lift), cos(t)*cos(lift))*near, f = normalize(-eye), s = normalize(cross(vec3(0., 1., 0.), f)), u = cross(f, s);
    vec3 r = ray(p, .56), dir = normalize(s*r.x + u*r.y + f*r.z), q = eye, v = dir;
    float h2 = dot(cross(q, v), cross(q, v)), clear = 1.; vec3 sum = vec3(0.); bool fell = false;
    float jitter = dither();
    for (int i = 0; i < 170; i++) {
        float d = length(q); if (d < 1.02) { fell = true; break; } if (d > 24. && dot(q, v) > 0.) break;
        float step1 = clamp((d - .92)*.17, .035, 1.6); if (abs(q.y) < 1.2 && d < 12.5) step1 = min(step1, .28 + abs(q.y)*.35);
        if (i == 0) step1 *= .5 + jitter;
        v += -1.5*h2*q/pow(d, 5.)*step1; vec3 next = q + v*step1;
        if (q.y*next.y < 0.) { vec3 at = mix(q, next, q.y/(q.y - next.y)); vec4 c = disk(at, normalize(v)); sum += clear*c.rgb; clear *= 1. - c.a; }
        // 盘面上方的稀薄热气
        float rr = length(q.xz); if (rr < 11. && rr > 2.2) sum += clear*warm(uDust, 2.)*.030*step1*exp(-abs(q.y)*5.5)*pow(3./rr, 2.)*smoothstep(2.2, 3.2, rr);
        q = next; if (clear < .02) break;
    }
    if (!fell && clear > .02) sum += clear*sky(normalize(v));
    return sum*1.05;
}` },

        // 流体墨境：层层弯折的墨流，按高低起伏打光，得到金属般的反光
        ink: { fps: 30, mega: 1.7, bloom: .55, body: `
// 正弦叠成的噪声：没有纹理插值的精度台阶，反复弯折后仍然光滑
float silk(vec3 p, int n) { float s = 0., a = .5; p *= 2.7; for (int i = 0; i < n; i++) { s += a*dot(sin(p), cos(p.zxy*1.31 + 1.7)); p = TURN*p*1.93 + 3.1; a *= .5; } return .5 + s*.36; }
float flow(vec2 p, out vec2 bend, out float vein) {
    float t = uTime*.045; p *= .62; vec3 a = vec3(p*.9, t + uSeed);
    vec2 q = vec2(silk(a, 3), silk(a + 5.2, 3)) - .5;
    vec3 b = vec3(p*.75 + q*2.6, t*1.25 + 11.); vec2 r = vec2(silk(b, 3), silk(b + 8.3, 3)) - .5;
    bend = q*1.3 + r; vein = r.x*r.y;
    return silk(vec3(p*.85 + r*3.1, t*.8 + 23.), 4);
}
vec3 scene(vec2 p) {
    vec2 b, x; float v, y, e = .008, h = flow(p, b, v), hx = flow(p + vec2(e, 0.), x, y), hy = flow(p + vec2(0., e), x, y);
    vec2 g = vec2(hx - h, hy - h)/e; vec3 n = normalize(vec3(-g*.42, 1.));
    vec3 light = normalize(vec3(sin(uTime*.07)*.8, .65, .62)), half1 = normalize(light + vec3(0., 0., 1.));
    float k = smoothstep(.22, .78, h), swirl = sat(length(b)*1.15), rim = pow(1. - n.z, 1.4);
    vec3 deep = warm(uSky, 2.2)*.10 + vec3(.002, .003, .007), mid = warm(uSky, 1.25)*.85, gold = warm(uDust, 1.7), rose = warm(uHot, 1.6);
    vec3 c = mix(deep, mid, smoothstep(.30, .72, h)*swirl);
    c = mix(c, rose*.8, smoothstep(.05, .32, b.x*1.1)*k*.75);
    c = mix(c, warm(uMain, 1.5)*.75, smoothstep(.10, .38, -b.y*1.1)*(1. - k)*.8);
    float ridge = exp(-pow((fract(h*7. + v*3.) - .5)*5.5, 2.))*smoothstep(.12, .5, swirl);
    c += gold*ridge*(.35 + 1.5*uBusy)*pow(max(0., dot(n, light)), 2.);
    float diffuse = .30 + .9*max(0., dot(n, light)), shine = pow(max(0., dot(n, half1)), 30.);
    c = c*diffuse*1.25 + mix(vec3(.9, .95, 1.), gold, .55)*shine*1.15*(.25 + swirl) + (.5 + .5*cos(TAU*(h*1.6 + vec3(0., .33, .67))))*rim*.16;
    float ring = length(p) - (1. - uBurst)*3.2; c += gold*uBurst*.55*exp(-ring*ring*30.);
    return c*1.12;
}` },

        // 极光雪原：极光帘幕、雪山和冰湖倒影，地平线的光随本地时间变化
        aurora: { fps: 30, mega: 1.25, bloom: .8, blend: .45, body: `
float curtain(vec2 p, float t) {
    float s = 0., a = 1.; vec2 q = p*.55;
    for (int i = 0; i < 4; i++) { q += (vec2(noise(vec3(q*1.1, t*.22 + uSeed)), noise(vec3(q*1.1 + 9., t*.19))) - .5)*1.35; float w = sin(q.x*2.1 + q.y*.9 + float(i)*1.7 + t*.10); s += a*pow(1. - abs(w), 9.); q = rot(.75)*q*1.35; a *= .62; }
    return s;
}
vec3 aurora(vec3 d, float j) {
    if (d.y < .015) return vec3(0.);
    vec3 sum = vec3(0.); float hue = .5 + .5*sin(uHour/24.*TAU + uTime*.013), pace = uTime*(1. + .5*uBusy);
    vec3 low = mix(vec3(.08, 1., .42), warm(uMain, 1.2), .45), high = mix(vec3(.55, .16, .95), warm(uHot, 1.3), .25 + .45*hue);
    for (int i = 0; i < 34; i++) {
        float k = (float(i) + j)/34., y = 1. + 1.5*k*k + .55*k, l = y/(d.y + .12); vec2 at = d.xz*l; float c = curtain(at, pace);
        float rays = .55 + .75*noise(vec3(at*7.5, pace*.45)), fade = exp(-k*3.1)*smoothstep(0., .05, k);
        sum += mix(low, high, smoothstep(.10, .75, k))*c*rays*fade*exp(-l*.10);
    }
    return sum*.125*smoothstep(.015, .16, d.y)*(1. + 1.4*uBurst + .35*uBusy);
}
float ridge(vec2 p, int n) { float s = 0., a = .55, w = 1.; p *= .22; for (int i = 0; i < n; i++) { float v = 1. - abs(noise(vec3(p, uSeed + 3.))*2. - 1.); v *= v; s += a*v*w; w = sat(v*1.7); p = rot(.6)*p*2.07; a *= .48; } return s; }
float land(vec2 p, int n) { float far = smoothstep(5., 15., length(p)); return (ridge(p, n)*3.7 - 1.0)*far - (1. - far)*.6; }
vec3 back(vec3 d, float j) {
    float dawn = exp(-pow((uHour - 6.3)/1.5, 2.)) + exp(-pow((uHour - 18.6)/1.5, 2.)), low = exp(-abs(d.y)*6.);
    vec3 c = mix(vec3(.004, .010, .026), vec3(.010, .030, .060), exp(-abs(d.y)*3.)) + mix(uSky*.05, warm(uDust, 1.6)*.75, dawn)*low*(.35 + .65*exp(-d.x*d.x*2.));
    return c + starfield(d, .34)*smoothstep(0., .3, d.y)*.8 + aurora(d, j);
}
vec3 scene(vec2 p) {
    float j = dither(), pan = .16*sin(uTime*.017); vec3 d = ray(p + vec2(0., .36), .50); d.xz = rot(pan)*d.xz;
    vec3 eye = vec3(uTime*.02, .30, 0.), mirror = d; bool water = d.y < 0.; float dim = 1., reach = 60.; vec3 from = eye;
    if (water) {
        float l = eye.y/-d.y; reach = l; vec3 at = eye + d*l; float ripple = exp(-l*.045);
        vec3 n = noise4(vec3(at.xz*vec2(2.2, 5.) , uTime*.35)).xyz - .5, m = noise4(vec3(at.xz*vec2(7., 15.), uTime*.6)).xyz - .5;
        mirror = normalize(vec3(d.x, -d.y, d.z) + vec3(n.x*.05 + m.x*.02, abs(n.y)*.02, n.z*.05)*ripple); dim = mix(.92, .30, sat(-d.y*1.7)); from = at + vec3(0., .01, 0.);
    }
    vec3 c = back(mirror, j); float top = mirror.y;
    if (top < .36) {
        float l = 4.5 + j*.4; float hit = -1.;
        for (int i = 0; i < 64; i++) { vec3 at = from + mirror*l; float gap = at.y - land(at.xz, 4); if (gap < .004*l) { hit = l; break; } l += max(.05, gap*.42); if (l > 46.) break; }
        if (hit > 0.) {
            vec3 at = from + mirror*hit; float e = .012*hit, h = land(at.xz, 6); vec3 n = normalize(vec3(h - land(at.xz + vec2(e, 0.), 6), e, h - land(at.xz + vec2(0., e), 6)));
            float snow = smoothstep(.36, .66, n.y + .12*noise(at*5.)); vec3 glow = mix(vec3(.10, .75, .42), warm(uMain, 1.2), .5);
            vec3 rock = mix(vec3(.010, .014, .024), vec3(.16, .21, .30), snow);
            vec3 lit = rock*(.16 + .9*max(0., dot(n, normalize(vec3(-.5, .6, -.35))))) + rock*glow*(.7 + 1.2*uBurst)*max(0., n.y);
            c = mix(lit, mix(vec3(.012, .035, .060), c, .35), 1. - exp(-hit*.028));
        }
    }
    if (water) { c = c*dim + vec3(.002, .008, .014); float mist = exp(-abs(d.y)*38.); c += uSky*.03*mist; }
    else c += uSky*.03*exp(-abs(d.y)*22.);
    return c*1.35;
}` },

        // 云海飞行：体积云，太阳和月亮的位置取本地时间
        clouds: { fps: 30, mega: 1.2, bloom: .7, blend: .30, body: `
float shape(vec3 p, int n) {
    // 大尺度决定云峰高低，小尺度负责侵蚀出絮状边缘
    vec3 q = p*vec3(.36, .55, .36) + vec3(uSeed, 0., 0.); float big = noise(q*.55 + 3.)*.65 + noise(q*1.3 + 8.)*.35, crest = mix(-1.0, 1.35, smoothstep(.28, .78, big)), body = (crest - p.y)*1.1; if (body < -.35) return 0.;
    float d = fbm(q*3.1 + vec3(0., uTime*.02, 0.), n); return sat(min(body, 1.1) + (d - .5)*2.6 - .12)*smoothstep(-1.9, -1.2, p.y);
}
vec3 scene(vec2 p) {
    float a = (uHour - 6.)/12.*PI, up = sin(a), day = smoothstep(-.26, .06, up), low = exp(-pow(up*2.8, 2.)); bool night = up < -.16;
    float yaw = .10*sin(uTime*.05), roll = .07*sin(uTime*.061); vec3 d = ray(rot(roll)*p - vec2(0., .14), .62); d.xz = rot(yaw)*d.xz;
    vec3 sun = normalize(vec3(.55*cos(a) + .18, max(night ? .30 : .05, abs(up)*.62), 1.)), eye = vec3(.6*sin(uTime*.04), 1.28 + .22*sin(uTime*.055), uTime*.62);
    float s = max(0., dot(d, sun)), h = max(0., d.y);
    vec3 noon = mix(vec3(.40, .62, .90), vec3(.045, .17, .50), pow(sat(h*1.5), .5)), dusk = mix(warm(uDust, 1.25)*1.1, mix(uSky, uHot, .28)*.32, pow(sat(h*2.2), .55)), dark = mix(vec3(.020, .035, .075), vec3(.003, .006, .018), sat(h*2.));
    vec3 air = mix(dark, mix(noon, dusk, low), day), glow = mix(vec3(.55, .68, 1.)*.5, mix(vec3(1., .94, .84)*2.6, vec3(1., .50, .20)*3.4, low), day);
    vec3 c = air + glow*(pow(s, 900.)*9. + pow(s, 60.)*.35 + pow(s, 6.)*.16);
    if (day < .9) c += starfield(d, .34)*(1. - day)*smoothstep(0., .25, d.y);
    // 只在云层厚度内步进
    float top = 1.75, base = -1.5, l0 = 0., l1 = 42.; if (eye.y > top && d.y >= 0.) return c;
    if (d.y > .0005) l1 = min(l1, (top - eye.y)/d.y); else if (d.y < -.0005) l1 = min(l1, (base - eye.y)/d.y);
    float clear = 1., l = l0 + dither()*.22; vec3 sum = vec3(0.); float phase = .32 + .95*pow(s, 9.) + .18*pow(s, 2.);
    for (int i = 0; i < 74; i++) {
        if (l > l1 || clear < .025) break; vec3 at = eye + d*l; float far = l*.052, v = shape(at, l < 9. ? 5 : 4);
        if (v > .01) {
            float shade = shape(at + sun*.28, 3) + shape(at + sun*.75, 3)*1.4, light = exp(-shade*1.15) + .10*exp(-shade*.3), powder = 1. - exp(-v*3.5);
            vec3 body = glow*light*phase*(.55 + .75*powder) + air*(.10 + .50*sat(at.y*.45 + .45));
            float bolt = uBurst*exp(-pow(length(at.xz - eye.xz - vec2(0., 7.))*.28, 2.)); body += (uMain + .4)*bolt*1.5;
            float alpha = 1. - exp(-v*(.075 + far)*3.6); sum += clear*alpha*mix(body, air, 1. - exp(-l*l*.0022)); clear *= 1. - alpha;
        }
        l += .10 + far*(v > .01 ? .75 : 1.4);
    }
    // 云层底下是更暗的下层云海
    if (d.y < 0.) c = mix(air*.75, c, exp(d.y*18.));
    return (sum + clear*c)*mix(1.25, .92, day);
}` },

        // 深海：光柱、浮游微光、鱼群与水母，巨鲸不定时游过
        abyss: { fps: 30, mega: 1.7, bloom: 1.0, blend: .6, body: `
float smin(float a, float b, float k) { float h = sat(.5 + .5*(b - a)/k); return mix(b, a, h) - k*h*(1. - h); }
float blob(vec3 p, vec3 r) { float k = length(p/r); return k*(k - 1.)/max(length(p/(r*r)), 1e-4); }
// 鲸：头朝 +x，尾鳍上下摆动
float whale(vec3 p, float t) {
    float tail = sat((-p.x - .1)/1.5); p.y += sin(t*1.05 + p.x*1.15)*.20*tail*tail; p.y -= .05*sin(t*1.05);
    float d = blob(p - vec3(.30, 0., 0.), vec3(1.02, .30, .30)); d = smin(d, blob(p - vec3(.86, -.04, 0.), vec3(.60, .21, .24)), .30);
    d = smin(d, blob(p - vec3(-.80, .03, 0.), vec3(.95, .13, .11)), .34);
    vec3 q = p; q.z = abs(q.z); vec3 fin = q - vec3(.42, -.16, .22); fin.xy = rot(-.35 + .18*sin(t*.7))*fin.xy; fin.xz = rot(.75)*fin.xz; d = smin(d, blob(fin - vec3(0., -.03, .28), vec3(.11, .030, .40)), .06);
    vec3 fluke = q - vec3(-1.68, .03, 0.); fluke.xz = rot(-.55)*fluke.xz; d = smin(d, blob(fluke - vec3(0., 0., .22), vec3(.12, .025, .30)), .07);
    return smin(d, blob(p - vec3(-.78, .13, 0.), vec3(.13, .085, .022)), .05);
}
vec3 water(vec2 p) { float v = p.y*.5 + .5; return mix(vec3(.0008, .004, .012), mix(vec3(.010, .10, .19), warm(uSky, 1.3)*.35, .4), pow(sat(v*.75 + .05), 1.9)); }
vec3 beams(vec2 p) {
    vec2 q = p - vec2(.35, 2.5); float a = q.x/-q.y*2.4, n = noise(vec3(a*3.2, uTime*.11, uSeed))*noise(vec3(a*7.5 + 4., uTime*.17, 2.)) + .35*noise(vec3(a*17., uTime*.23, 5.))*noise(vec3(a*3., uTime*.09, 8.));
    return mix(vec3(.12, .55, .72), uSky, .3)*n*n*pow(sat(p.y*.42 + .50), 1.8)*1.15;
}
vec3 plankton(vec2 p) {
    vec3 sum = vec3(0.);
    for (int k = 0; k < 4; k++) {
        float n = 3.2 + 2.6*float(k); vec2 q = p*n + vec2(uTime*.10*(1. - float(k)*.15), -uTime*.075) + float(k)*13.7; q += (noise4(vec3(q*.35, uTime*.08)).xy - .5)*1.1;
        vec2 id = floor(q), f = fract(q) - .5; vec3 h = hash3(vec3(id, float(k))); vec2 o = (h.xy - .5)*.7; float r = length(f - o), blink = pow(.5 + .5*sin(uTime*(.35 + h.z) + h.x*50.), 3.);
        sum += mix(uMain, vec3(.6, .9, 1.), h.y)*exp(-r*r*(k == 0 ? 90. : 420.))*(k == 0 ? .10 : .75)*blink*step(.45, h.z);
    }
    return sum*(1. + .8*uBusy);
}
float school(vec2 p, float k, out float glint) {
    float t = uTime*.05 + k*3.7 + uSeed; vec2 c = vec2(sin(t)*2.1, .20*sin(t*2.3 + k) - .12 + .28*k), v = vec2(cos(t), .1); glint = 0.;
    vec2 q = p - c; q.x *= sign(v.x + .0001); float bend = noise(vec3(q*1.4, uTime*.14 + k)) - .5; q.y += bend*.42; float mask = smoothstep(1., .35, length(q/vec2(.95, .27))); if (mask <= 0.) return 0.;
    vec2 g = vec2(.092, .046)*(1. - .22*k), w = q/g; w.x += floor(w.y)*.37 - uTime*.0; vec2 id = floor(w), f = fract(w) - .5; vec2 h = hash3(vec3(id, k + 2.)).xy; f += (h - .5)*vec2(.35, .3) + vec2(.08*sin(uTime*2. + h.x*30.), .1*sin(uTime*1.4 + h.y*40.)); if (h.x > mask*.95) return 0.;
    f.y += .05*sin(f.x*7. + uTime*8. + h.y*20.); float body = 1. - length(f*vec2(2.7, 7.5)), fork = 1. - max(abs(f.x + .36)*9., abs(abs(f.y) - (-.36 - f.x)*.5 - .05)*13.);
    glint = pow(.5 + .5*sin(uTime*1.3 + q.x*7. + bend*18. + h.y*3.), 8.); return smoothstep(0., .22, max(body, fork));
}
vec3 jelly(vec2 p, float k) {
    float t = uTime*.35 + k*2.1, beat = sin(t*3.1), z = .30 + .62*hash(k*3.3 + 3.); vec2 c = vec2(sin(k*2.4 + uSeed)*1.9 + .25*sin(t*.3 + k), mod(k*.83 + uTime*.018*z, 3.2) - 1.6); vec2 q = (p - c)/(.20*z); if (abs(q.x) > 2.2 || q.y > 1.6 || q.y < -5.5) return vec3(0.);
    q.x /= 1. - .10*beat*smoothstep(.6, -.4, q.y); float r = length(q*vec2(1., 1.15)), dome = smoothstep(1.02, .94, r)*smoothstep(-.16, -.05, q.y + .06*cos(q.x*15.)), rim = exp(-pow((r - .95)*9., 2.))*smoothstep(-.14, .0, q.y), ribs = .5 + .5*cos(asin(clamp(q.x/max(.3, sqrt(max(.01, 1. - q.y*q.y))), -1., 1.))*13.);
    float legs = 0., s = -q.y; if (s > 0.) for (int i = 0; i < 9; i++) { float h = hash(float(i)*1.7 + k), u = (float(i) - 4.)*.20, x = u*(1. - s*.07) + .10*s*sin(s*(1.0 + h) - t*2.6 + h*5.); legs += exp(-pow((q.x - x)*(38. - 4.*s), 2.))*exp(-s*(.45 + .5*h)); }
    if (s > -.1) { float w = .30*exp(-s*.35); legs += exp(-pow(q.x/w + .5*sin(s*3. - t*3.), 2.))*(.35 + .65*noise(vec3(q.x*9. + sin(s*4. - t*3.), s*3.5 - t*2., k)))*exp(-s*.85)*.55; }
    vec3 tint = mix(uMain, uHot, step(.66, hash(k*7.7))*.8); return tint*(dome*(.05 + .17*ribs*r*r + .12*exp(-dot(q, q)*5.)) + rim*.24 + legs*.22 + .055*exp(-dot(q, q)*.7))*z*(1. + .5*beat*rim);
}
vec3 scene(vec2 p) {
    vec3 c = water(p) + beams(p)*.55;
    // 远处海山
    for (int i = 0; i < 3; i++) { float k = float(i), h = -1.02 + .24*(2. - k) + .42*(fbm(vec3(p.x*(.8 + .35*k) + k*9. + uTime*.004*(k + 1.), k, uSeed), 5) - .5); c = mix(c, water(vec2(p.x, -.75 - .12*k))*(1.25 - .45*k), smoothstep(.012, -.012, p.y - h)); }
    // 每约 95 秒一头鲸横穿全部屏幕
    float loop = 95., n = floor((uTime + 62.)/loop), t = mod(uTime + 62., loop), side = hash(n + uSeed) > .5 ? 1. : -1., deep = 3.3 + 1.3*hash(n + 5.);
    float x = mix(-7.5, 7.5, t/loop), y = -.10 + .5*(hash(n + 9.) - .5) + .10*sin(uTime*.12); vec2 o = vec2((p.x*side - x), p.y - y);
    if (abs(o.x) < 2.35 && abs(o.y) < .85) {
        vec3 d = normalize(vec3(o*.42, 1.)), at = vec3(o.x, o.y, -1.6)*vec3(1., 1., 1.); d = vec3(0., 0., 1.); at.yz = rot(-.38)*at.yz; d.yz = rot(-.38)*d.yz; at.xz = rot(.42)*at.xz; d.xz = rot(.42)*d.xz; at *= 1.08; float l = 0., near = 1.; bool hit = false;
        for (int i = 0; i < 40; i++) { float v = whale(at + d*l, uTime); near = min(near, v); if (v < .006) { hit = true; break; } l += v*.8; if (l > 3.8) break; }
        if (hit) {
            vec3 q = at + d*l; vec2 e = vec2(.012, 0.); vec3 m = normalize(vec3(whale(q + e.xyy, uTime), whale(q + e.yxy, uTime), whale(q + e.yyx, uTime)) - whale(q, uTime));
            float caustic = pow(1. - abs(noise(vec3(q.xz*4.5, uTime*.6))*2. - 1.), 4.), pleat = 1. - .30*smoothstep(-.04, -.12, q.y)*smoothstep(.0, .35, q.x)*(.5 + .5*sin(atan(q.y, q.z)*44.));
            vec3 skin = mix(vec3(.018, .055, .085), vec3(.16, .26, .31), smoothstep(.0, -.6, m.y))*pleat; vec3 lit = skin*(.30 + 2.4*max(0., m.y)) + vec3(.05, .26, .34)*caustic*max(0., m.y)*1.2 + vec3(.02, .13, .19)*pow(1. - abs(dot(m, d)), 3.);
            float dots = smoothstep(.80, .92, noise(q*21.))*smoothstep(-.02, .10, -abs(q.y + .02) + .11); lit += uMain*dots*(.8 + 1.5*uBusy)*(.6 + .4*sin(uTime*1.7 + q.x*6.));
            c = mix(lit, water(p)*1.1, .30 + .06*deep);
        }
    }
    for (int i = 0; i < 9; i++) c += jelly(p, float(i) + 1.);
    for (int i = 0; i < 3; i++) { float g, m = school(p, float(i), g); c = mix(c, water(p)*.45 + mix(vec3(.25, .65, .78), uMain, .3)*(.10 + 1.3*g*(1. + uBusy)), m*(.85 - .2*float(i))); }
    c += plankton(p) + beams(p)*.35;
    float ring = length(p) - (1. - uBurst)*3.4; c += uMain*uBurst*.9*exp(-ring*ring*16.)*(.4 + noise(vec3(p*9., uTime)));
    return c*1.45;
}` },

        // 分形圣殿：沿中轴穿行的无限嵌套建筑，光来自结构自身
        fractal: { fps: 30, mega: 1.35, bloom: 1.05, blend: .55, body: `
vec4 trap;
// 门格海绵一类的方格建筑：每层挖去十字，层间略微扭转。镜头沿中央通道前进，通道天然是空的
vec2 path(float z) { return vec2(.13*sin(z*.31), .11*sin(z*.43 + 1.)); }
float map(vec3 p) {
    p.xy = rot(.35*sin(p.z*.10 + uSeed) + uTime*.006)*p.xy; float morph = .5 + .5*sin(uTime*.031 + uSeed), d = -1., s = 1.; vec3 q = p; trap = vec4(9., 9., 0., 0.);
    for (int i = 0; i < 5; i++) {
        vec3 a = mod(q*s, 2.) - 1.; s *= 3.; vec3 k = abs(1. - 3.*abs(a)); float da = max(k.x, k.y), db = max(k.y, k.z), dc = max(k.z, k.x), c = (min(da, min(db, dc)) - 1.)/s;
        if (c > d) { d = c; trap.z = float(i); } float edge = abs(da - db) + abs(db - dc); trap.x = min(trap.x, edge + float(i)*.03); if (i == 1) trap.w = hash(dot(floor(q*s*.1667), vec3(1., 7., 13.)));
        trap.y = min(trap.y, abs(c)*s); q.xy = rot(.10*morph)*q.xy; q += vec3(.0, .04, .02)*morph;
    }
    return d;
}
vec3 scene(vec2 p) {
    float go = uTime*.17 + uSeed, spin = .22*sin(uTime*.041); vec3 eye = vec3(path(go), go), f = normalize(vec3(path(go + .9), go + .9) - eye + vec3(.34*sin(uTime*.053), .22*sin(uTime*.067), 0.)), s = normalize(cross(vec3(0., 1., 0.), f)), u = cross(f, s);
    vec3 r = ray(rot(spin)*p, .80), d = normalize(s*r.x + u*r.y + f*r.z); float pixel = uWorld.w/uSize.y*.5*.8, l = .01 + .01*dither(), hit = -1.; int n = 0; vec3 halo = vec3(0.);
    for (int i = 0; i < 96; i++) {
        float v = map(eye + d*l); float gate = pow(.5 + .5*cos((eye.z + d.z*l)*PI - uTime*.9), 24.); halo += mix(uMain, uHot, .5 + .5*sin((eye.z + d.z*l)*.7))*gate*exp(-l*.42)*min(v, .1)*.22;
        if (v < pixel*l*.6) { hit = l; break; } l += v; n = i; if (l > 14.) break;
    }
    vec3 deep = mix(warm(uSky, 1.4)*.10, warm(uDust, 1.3)*.55, exp(-dot(p, p)*2.2)), c = deep;
    if (hit > 0.) {
        vec3 at = eye + d*hit; float v = map(at); vec4 o = trap; vec2 e = vec2(max(.0007, pixel*hit*.7), 0.); vec3 m = normalize(vec3(map(at + e.xyy), map(at + e.yxy), map(at + e.yyx)) - v + 1e-7);
        float ao = sat(1.15 - float(n)*.017), open1 = sat(map(at + m*.10)/.10)*.6 + .4*sat(map(at + m*.03)/.03), head = max(0., dot(m, -d)), light = 1./(1. + hit*hit*.9);
        vec3 stone = mix(vec3(.050, .062, .088), warm(uDust, 1.6)*.34, step(.55, o.w)*.8), ahead = normalize(vec3(path(go + 3.), go + 3.) - at);
        c = stone*(open1*(.05 + .10*max(0., m.y)) + head*light*1.1*open1 + warm(uDust, 1.2)*max(0., dot(m, ahead))*.9/(1. + .35*pow(length(eye + f*3. - at), 2.)))*ao;
        vec3 h = normalize(ahead - d); c += warm(uDust, 1.1)*pow(max(0., dot(m, h)), 40.)*.55*open1;
        float seam = smoothstep(.10, .0, o.x)*step(1.5, o.z), pulse1 = exp(-fract(at.z*.25 - uTime*(.12 + .14*uBusy) + o.w)*5.); c += mix(uMain, uHot, step(.84, o.w))*seam*(.04 + 1.9*pulse1)*light*1.5;
        float ring = at.z - eye.z - (1. - uBurst)*10.; c += (uDust + .2)*uBurst*1.6*exp(-ring*ring*5.)*open1; c = mix(deep, c, exp(-hit*.30));
    }
    return (c + halo)*1.55;
}` },

        // 星河：从旋臂上方掠过的棘旋星系；近处的星另由粒子绘制，有真实的前后视差
        galaxy: { fps: 30, mega: 1.4, bloom: .8, blend: .5, stars: 5200, body: `
vec3 scene(vec2 p) {
    float t = uTime*.012 + uSeed, lift = .36 + .13*sin(uTime*.019), far = 2.75 + .45*sin(uTime*.014 + 2.); p = rot(-.30 + .06*sin(uTime*.02))*p;
    vec3 eye = vec3(sin(t)*cos(lift), sin(lift), cos(t)*cos(lift))*far, f = normalize(vec3(.25*sin(t*1.7), -.04, .1) - eye), s = normalize(cross(vec3(0., 1., 0.), f)), u = cross(f, s), r = ray(p, .56), d = normalize(s*r.x + u*r.y + f*r.z);
    vec3 sum = vec3(0.); float clear = 1., j = dither(), thick = .30;
    float a = (thick - eye.y)/d.y, b = (-thick - eye.y)/d.y, l0 = max(0., min(a, b)), l1 = max(a, b); if (l1 > 0. && l0 < 9.) {
        l1 = min(l1, l0 + 4.5); float dl = (l1 - l0)/44.;
        for (int i = 0; i < 44; i++) {
            vec3 q = eye + d*(l0 + (float(i) + j)*dl); float R = length(q.xz); if (R > 2.7) continue; float turn = atan(q.z, q.x) + uTime*.010;
            float arm = pow(.5 + .5*cos(2.*(turn - 3.1*log(R + .10))), 2.4), spur = pow(.5 + .5*cos(4.*(turn - 2.7*log(R + .13)) + 1.3), 3.), high = abs(q.y);
            vec3 w = vec3(rot(-uTime*.010)*q.xz, q.y*2.2).xzy; float n = fbm(w*5.5 + uSeed, 4), m = fbm(w*13. + 5., 3), disk1 = exp(-R*1.35)*exp(-high*high/(.0022 + .003*R)), bulge = exp(-dot(q*vec3(1., 1.5, 1.), q*vec3(1., 1.5, 1.))*34.);
            float gas = disk1*(.07 + 2.3*(arm + .30*spur)*smoothstep(.36, .74, n)*(.35 + 1.1*smoothstep(.35, .75, m)))*smoothstep(2.7, 1.8, R);
            float lane = exp(-high*high/.0012)*smoothstep(.46, .70, m)*(.25 + smoothstep(.15, .75, pow(.5 + .5*cos(2.*(turn - 3.1*log(R + .10)) + .75), 2.)))*smoothstep(.10, .3, R)*smoothstep(2.3, .9, R);
            vec3 tone = mix(warm(uSky, .75)*.95 + .16, warm(uDust, 1.1), exp(-R*1.9)); vec3 birth = uHot*smoothstep(.56, .74, m)*arm*disk1*6.5*(1. + uBusy);
            float grain = pow(noise(w*62.), 10.)*18.*disk1*(arm + .2); float shell = uBurst*2.*exp(-pow((R - (1. - uBurst)*2.6)*7., 2.))*disk1;
            sum += clear*(tone*(gas*3.8 + grain + shell) + birth + mix(warm(uDust, 1.1), vec3(1., .95, .86), .5)*(bulge*3.6 + exp(-R*R*420. - high*high*900.)*9.))*dl; clear *= exp(-lane*dl*13.);
        }
    }
    float veil = fbm(d*3. + 4., 4); return sum*1.5 + clear*(starfield(d, .30)*.7 + uSky*.022*veil*veil);
}` },

        // 深空日出：轨道视角，大气散射、云层和夜面城市灯火
        orbit: { fps: 30, mega: 2.0, bloom: 1.0, body: `
float ball(vec3 o, vec3 d, float r, out float far) { float b = dot(o, d), c = dot(o, o) - r*r, h = b*b - c; if (h < 0.) { far = -1.; return -1.; } h = sqrt(h); far = -b + h; return -b - h; }
vec3 scene(vec2 p) {
    float cycle = 150., t = mod(uTime, cycle)/cycle, rise = mix(-.115, .24, smoothstep(0., 1., .5 - .5*cos(t*TAU))); p.y += .10; p = rot(-.10)*p;
    vec3 r = ray(p, .62), eye = vec3(0., 1.085, 0.), sun = normalize(vec3(.30, -.365 + rise, 1.)); float far, hit = ball(eye, r, 1., far); vec3 c = vec3(0.);
    float s = max(0., dot(r, sun)), near = 1e3; { float b = dot(eye, r); near = b < 0. ? length(eye + r*-b) : length(eye); } float seen = smoothstep(.996, 1.004, length(eye + sun*max(0., -dot(eye, sun))));
    vec3 sky = mix(vec3(.16, .42, 1.), uSky, .45), gold = mix(vec3(1., .50, .20), uDust, .5);
    if (hit < 0.) {
        c = starfield(r, .32)*smoothstep(1.0, 1.03, near)*(1. - .55*seen); c += vec3(1., .96, .90)*seen*(smoothstep(.99990, .99996, s)*40.) + gold*seen*(.0016/(2.*(1. - s) + .00016)*.55 + pow(s, 220.)*.20);
    } else {
        vec3 at = eye + r*hit, n = at; float drift = uTime*.0045; vec3 q = at; q.yz = rot(drift)*q.yz; float sunlit = dot(n, sun), day = smoothstep(-.03, .16, sunlit), land = smoothstep(.50, .54, fbm(q*3.2 + uSeed, 5)), detail = fbm(q*21., 4);
        float cloud = smoothstep(.53, .76, fbm(q*vec3(7., 7., 9.) + vec3(uTime*.002) + 2.*fbm(q*4. + 7., 3), 6)); vec3 half1 = normalize(sun - r), sea = vec3(.004, .020, .050);
        vec3 body = mix(sea, mix(vec3(.05, .07, .035), vec3(.20, .15, .09), detail), land); body = body*day*2.2 + gold*pow(max(0., dot(n, half1)), 130.)*(1. - land)*day*2.6;
        float dusk = exp(-pow(sunlit*11., 2.)); body = mix(body, (vec3(.75)*day + gold*dusk*.55 + vec3(.006, .011, .020))*(.45 + .7*cloud), cloud*.88);
        float block = smoothstep(.55, .8, fbm(q*15. + 3., 3)), cell = pow(noise(q*230.), 5.)*2.2 + pow(noise(q*95.), 6.)*1.6; body += vec3(1., .62, .26)*land*block*cell*(1. - smoothstep(-.10, .03, sunlit))*(1. - cloud*.85)*(1.6 + 2.2*uBusy);
        // 极区方向的雷暴闪光
        float cellt = floor(uTime*2.2), flash = step(.80, hash(cellt))*hash(uTime*31.); vec3 spot = normalize(vec3(hash(cellt + 1.) - .5, 1.3, .35 + .5*hash(cellt + 2.))); body += vec3(.55, .72, 1.)*cloud*flash*exp(-dot(at - spot, at - spot)*900.)*2.5*(1. - day);
        c = body*exp(-hit*.55);
    }
    // 大气：沿视线最近点的高度和太阳方位决定颜色
    float height = max(0., near - 1.), rim = hit < 0. ? exp(-height*52.) : exp(-pow(max(0., dot(normalize(eye + r*max(hit, 0.)), -r)), .8)*7.); vec3 edge = hit < 0. ? normalize(eye + r*max(0., -dot(eye, r))) : normalize(eye + r*hit); float lit = smoothstep(-.28, .20, dot(edge, sun)), toward = pow(s, 5.);
    vec3 scatter = mix(sky, gold*1.5, sat(pow(s, 14.)*1.05)*exp(-height*(hit < 0. ? 30. : 0.)))*lit*(.35 + 2.3*toward); c += scatter*rim*1.55 + sky*exp(-height*16.)*lit*.16*step(hit, 0.);
    float airglow = hit < 0. ? exp(-pow((height - .024)*190., 2.)) : 0.; c += mix(vec3(.15, .8, .38), uMain, .5)*airglow*.11*(1. - .7*toward)*(1. + uBusy);
    // 日冕光斑沿地平线铺开
    vec2 off = p - vec2(asin(clamp(sun.x, -1., 1.))/.62, 0.); c += gold*seen*exp(-abs(near - 1.)*85.)*exp(-off.x*off.x*1.6)*1.5; c += uDust*uBurst*rim*1.6;
    return c*1.15;
}` }
    };

    const FINAL = `#version 300 es
precision highp float; uniform sampler2D uMap, uBloom; uniform vec2 uSize; uniform float uTime, uVisible, uGlow; in vec2 vUv; out vec4 color;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
// 画面以低于屏幕的分辨率绘制，用双三次插值放大，边缘比线性放大清楚
vec3 cubic(vec2 uv) {
    vec2 at = uv*uSize, c = floor(at - .5) + .5, f = at - c, w0 = f*(-.5 + f*(1. - .5*f)), w1 = 1. + f*f*(-2.5 + 1.5*f), w2 = f*(.5 + f*(2. - 1.5*f)), w3 = f*f*(-.5 + .5*f), w = w1 + w2, m = (c + w2/w)/uSize, a = (c - 1.)/uSize, b = (c + 2.)/uSize;
    vec3 s = texture(uMap, m).rgb*w.x*w.y + texture(uMap, vec2(m.x, a.y)).rgb*w.x*w0.y + texture(uMap, vec2(a.x, m.y)).rgb*w0.x*w.y + texture(uMap, vec2(b.x, m.y)).rgb*w3.x*w.y + texture(uMap, vec2(m.x, b.y)).rgb*w.x*w3.y;
    return max(s/(w.x*w.y + w.x*w0.y + w0.x*w.y + w3.x*w.y + w.x*w3.y), 0.);
}
vec3 film(vec3 x) { return clamp((x*(2.51*x + .03))/(x*(2.43*x + .59) + .14), 0., 1.); }
void main() {
    vec3 c = cubic(vUv) + texture(uBloom, vUv).rgb*uGlow*.42; vec2 q = vUv - .5; c *= 1. - dot(q, q)*.45;
    c = pow(film(c*.82), vec3(1./2.2)); c += (hash(gl_FragCoord.xy + fract(uTime)*61.) - .5)*.012; color = vec4(max(c, 0.)*uVisible, 1.);
}`;
    const STAR_VS = `#version 300 es
precision highp float; uniform vec4 uWorld; uniform vec2 uSize; uniform float uTime, uVisible, uUnit; uniform vec3 uSky, uDust; out vec3 vTone; out float vWide;
float hash(float n) { return fract(sin(n*12.9898)*43758.5453); }
void main() {
    // 近处的星迎面掠过：深度循环推进，位置由序号决定，所有屏幕一致
    float i = float(gl_VertexID), a = hash(i + .1), b = hash(i + 7.3), c = hash(i + 3.7), z = 1. - fract(c + uTime*.0075*(.6 + .8*hash(i + 9.)));
    vec2 p = (vec2(a, b) - .5)*vec2(15., 6.)/(z*3. + .18); gl_Position = vec4((p - uWorld.xy)/uWorld.zw*2. - 1., 0., 1.);
    float mag = pow(hash(i + 5.), 14.), size = (.55 + 3.2*mag)*(.7 + .35/(z + .3)); vWide = max(2.5, size*3.4*uUnit); gl_PointSize = vWide;
    vTone = mix(uDust*.8 + .3, uSky*.7 + .45, hash(i + 2.))*(.16 + 1.5*mag)*smoothstep(1., .82, z)*smoothstep(0., .10, z)*(.8 + .2*sin(uTime*(1. + 2.*a) + b*50.))*uVisible;
}`;
    const STAR_FS = `#version 300 es
precision highp float; in vec3 vTone; in float vWide; out vec4 color; void main() { vec2 q = gl_PointCoord*2. - 1.; float r = dot(q, q); if (r > 1.) discard; color = vec4(vTone*(exp(-r*9.) + .10*(1. - r)*(1. - r)), 0.); }`;

    const api = { list, source: name => COMMON + list[name].body + MAIN, FINAL, STAR_VS, STAR_FS };
    if (typeof module !== 'undefined') module.exports = api;
    else window.NightwatchShaders = api;
})();
