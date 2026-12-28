// 屏保 WebGL2 公共部分：编译、HDR 缓冲、多级辉光。字符幻化和各实景场景共用。
(() => {
    'use strict';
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

    function compile(gl, vertex, fragment) {
        const program = gl.createProgram();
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

    class Surface {
        /** 不支持 WebGL2 或浮点渲染时抛错，由页面改用二维画面。 */
        constructor(canvas) {
            const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });   // 没有硬件加速时宁可不用，免得 CPU 硬算
            if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 unavailable');
            this.gl = gl; this.canvas = canvas; this.targets = [];
            this.empty = gl.createVertexArray();
            this.programs = { down: this.program(SCREEN_VS, DOWN_FS), up: this.program(SCREEN_VS, UP_FS) };
        }
        program(vertex, fragment) { return compile(this.gl, vertex, fragment); }
        use(name) { const { program, at } = this.programs[name]; this.gl.useProgram(program); return at; }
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
        /** 主缓冲加六级缩小的辉光缓冲。 */
        chain(w, h, depth) { return [this.target(w, h, depth), ...[1, 2, 3, 4, 5, 6].map(i => this.target(Math.max(2, w >> i), Math.max(2, h >> i)))]; }
        discard() { const { gl } = this; for (const t of this.targets) { gl.deleteTexture(t.map); gl.deleteFramebuffer(t.frame); if (t.buffer) gl.deleteRenderbuffer(t.buffer); } this.targets = []; }
        bloom(hdr, mips) {
            const { gl } = this;
            gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.empty);
            const down = this.use('down'); let source = hdr;
            gl.uniform1i(down.uMap, 0);
            mips.forEach((mip, i) => { gl.uniform1f(down.uFirst, i ? 0 : 1); gl.uniform2f(down.uStep, 1/source.w, 1/source.h); this.pass(source, mip); source = mip; });
            const up = this.use('up'); gl.uniform1i(up.uMap, 0); gl.enable(gl.BLEND); gl.blendColor(0.62, 0.62, 0.62, 1); gl.blendFunc(gl.ONE, gl.CONSTANT_COLOR);
            for (let i = mips.length - 1; i > 0; i--) { gl.uniform2f(up.uStep, 1/mips[i].w, 1/mips[i].h); gl.blendColor(0.55, 0.55, 0.55, 1); gl.blendFunc(gl.CONSTANT_COLOR, gl.CONSTANT_COLOR); this.pass(mips[i], mips[i-1]); }
            gl.disable(gl.BLEND);
        }
        pass(from, to) { const { gl } = this; gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame); gl.viewport(0, 0, to.w, to.h); gl.bindTexture(gl.TEXTURE_2D, from.map); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    }
    window.NightwatchGpu = { Surface, SCREEN_VS, compile };
})();
