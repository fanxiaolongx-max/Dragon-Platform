'use strict';
// 卡片屏幕上二维码里的口令，传送门和键鼠遥控用：只能用一次，谁先打开就换成谁的通行证（存在那台手机里，不进网址），
// 马上换新的二维码，所以转发出去的网址打不开。没人扫时也定时换，拍下来的照片很快失效。
const crypto = require('crypto');

const secret = () => crypto.randomBytes(16).toString('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

class Tickets {
    /** limits：codeMs 多久换一次，oldCodeMs 换下来的还能用多久，passes 最多几张通行证。show(码)：换了新的。 */
    constructor(limits, show) { Object.assign(this, { limits, show, code: secret(), codeAt: Date.now(), old: null, passes: new Set(), ownerPass: secret() }); }
    /** 换新的二维码。没被用过的旧码再留一会儿：有人可能正举着手机在扫。 */
    renew(used) { this.old = used ? null : { code: this.code, until: Date.now() + this.limits.oldCodeMs }; this.code = secret(); this.codeAt = Date.now(); this.show(this.code); }
    tick() { if (Date.now() - this.codeAt > this.limits.codeMs) this.renew(false); }
    /** 口令换通行证；本来就是通行证时原样返回，都不是返回空；人满了返回 'full'，不浪费这个码。 */
    admit(token, full) {
        if (same(token, this.ownerPass) || [...this.passes].some(pass => same(token, pass))) return token;
        const old = this.old && Date.now() < this.old.until && same(token, this.old.code);
        if (!old && !same(token, this.code)) return '';
        if (full) return 'full';
        if (old) this.old = null; else this.renew(true);
        if (this.passes.size >= this.limits.passes) this.passes.delete(this.passes.values().next().value);
        const pass = secret(); this.passes.add(pass); return pass;
    }
}

module.exports = { Tickets };
