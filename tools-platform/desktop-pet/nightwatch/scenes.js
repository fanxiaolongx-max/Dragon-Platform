// 实景场景的渲染器：低分辨率 HDR 绘制 → 辉光 → 放大到屏幕。画面只由共同时钟决定，多屏天然同步。
(() => {
    'use strict';
    const { Surface, SCREEN_VS } = window.NightwatchGpu, Shaders = window.NightwatchShaders;
    const linear = rgb => rgb.map(v => (v/255)**2.2), parse = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

    /** 三维随机数纹理，固定种子：每块屏幕得到同一份噪声。 */
    function noiseData(size) {
        let seed = 20261228;
        const data = new Uint8Array(size**3*4);
        for (let i = 0; i < data.length; i++) { seed = Math.imul(seed ^ seed >>> 15, 1 | seed) + 0x6D2B79F5 | 0; data[i] = (seed ^ seed >>> 13) >>> 24; }
        return data;
    }

    class Scenes extends Surface {
        /** budget：这块屏幕可用的绘制像素；native：放大后的画布倍率。 */
        constructor({ canvas, name, width, height, scale, theme, world, extent = [-1, 1], seed = 0, share = 1, eco = false }) {
            super(canvas);
            const { gl } = this, spec = Shaders.list[name];
            Object.assign(this, { name, spec, width, height, world, extent, seed, visible: 1, busy: 0, burst: 0, frame: 0, fps: eco ? Math.min(24, spec.fps) : spec.fps });
            this.colors = { uSky: linear(theme.sky), uDust: linear(theme.dust), uMain: linear(parse(theme.rain)), uHot: linear(parse(theme.accent)) };
            Object.assign(this.programs, { scene: this.program(SCREEN_VS, Shaders.source(name)), final: this.program(SCREEN_VS, Shaders.FINAL) });
            if (spec.stars) this.programs.stars = this.program(Shaders.STAR_VS, Shaders.STAR_FS);
            this.noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, this.noise);
            gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 64, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, noiseData(64));
            for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, side, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            const area = width*height, screen = Math.min(scale, Math.sqrt(2600000/area));
            canvas.width = Math.round(width*screen); canvas.height = Math.round(height*screen);
            this.base = Math.min(screen, Math.sqrt(spec.mega*1e6*share*(eco ? 0.5 : 1)/area));
            this.resize(1);
        }
        resize(quality) {
            this.discard();
            this.quality = quality; this.fresh = true;
            const scale = this.base*Math.sqrt(quality);
            this.targets = this.chain(Math.max(16, Math.round(this.width*scale)), Math.max(16, Math.round(this.height*scale)));
        }
        use(name) {
            const { gl } = this, at = super.use(name), [first] = this.targets;
            gl.uniform2f(at.uSize, first.w, first.h); gl.uniform4fv(at.uWorld, this.world); gl.uniform2fv(at.uExtent ?? null, this.extent); gl.uniform1f(at.uTime, this.time); gl.uniform1f(at.uVisible, this.visible);
            for (const [key, value] of Object.entries(this.colors)) gl.uniform3fv(at[key], value);
            return at;
        }
        /** time 为共同时钟的秒数。 */
        draw(dt, time) {
            const { gl, spec, canvas } = this, [hdr, ...mips] = this.targets, now = new Date();
            this.time = time; this.frame++;
            gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.empty);
            gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.frame); gl.viewport(0, 0, hdr.w, hdr.h);
            if (spec.blend && !this.fresh) { gl.enable(gl.BLEND); gl.blendColor(spec.blend, spec.blend, spec.blend, 1); gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE_MINUS_CONSTANT_COLOR); }
            this.fresh = false;
            const at = this.use('scene');
            gl.uniform1f(at.uSeed, this.seed % 40); gl.uniform1f(at.uHour, this.hour ?? now.getHours() + now.getMinutes()/60 + now.getSeconds()/3600);
            gl.uniform1f(at.uBusy, this.busy); gl.uniform1f(at.uBurst, this.burst); gl.uniform1f(at.uFrame, this.frame);
            gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, this.noise); gl.uniform1i(at.uNoise, 2); gl.activeTexture(gl.TEXTURE0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            this.bloom(hdr, mips);
            const final = this.use('final'); gl.uniform1i(final.uMap, 0); gl.uniform1i(final.uBloom, 1); gl.uniform1f(final.uGlow, spec.bloom);
            gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mips[0].map); gl.activeTexture(gl.TEXTURE0);
            this.pass(hdr, { frame: null, w: canvas.width, h: canvas.height });
            if (spec.stars) {
                const star = this.use('stars'); gl.uniform1f(star.uUnit, canvas.height/1080);
                gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.POINTS, 0, spec.stars);
            }
        }
    }
    window.NightwatchScenes = { Scenes, has: name => Object.hasOwn(Shaders.list, name) };
})();
