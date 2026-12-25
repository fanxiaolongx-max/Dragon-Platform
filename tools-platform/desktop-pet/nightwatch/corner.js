// 屏保角落里的小字：时间、日期、版本和三方 Agent 剩余额度。排版是纯函数，绘制只依赖 canvas 2D。
(() => {
    'use strict';
    const STAY = 40, FADE = 1.6;   // 每个角落停留的秒数、淡入淡出的秒数
    const two = value => String(value).padStart(2, '0');

    /** 屏保要显示的内容；没有额度数据的 Agent 不列出。 */
    function content({ now, lang = 'zh', version = '', agents = [] }) {
        const en = lang === 'en';
        const date = en ? now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
            : `${now.getMonth()+1}月${now.getDate()}日 周${'日一二三四五六'[now.getDay()]}`;
        const cell = (label, value) => value >= 0 ? { label, value } : null;
        return {
            time: `${two(now.getHours())}:${two(now.getMinutes())}`, date,
            product: version ? `Dragon Claw v${version}` : 'Dragon Claw',
            agents: (Array.isArray(agents) ? agents : []).filter(row => row && (row.five >= 0 || row.week >= 0)).slice(0, 4).map(row => ({
                name: String(row.name || ''), cells: [cell(en ? '5h' : '5小时', row.five), cell(en ? 'week' : '本周', row.week)]
            }))
        };
    }

    class Corner {
        constructor({ width, height, random = Math.random }) {
            Object.assign(this, { width, height, random, time: 0, corner: Math.floor(random()*4), info: null });
        }
        /** 随机换到另一个角落，不停在原处。 */
        move() { this.corner = (this.corner + 1 + Math.floor(this.random()*3)) % 4; this.time = 0; }

        draw(ctx, dt, visible) {
            if (!this.info) return;
            this.time += dt;
            if (this.time >= STAY) this.move();
            const alpha = Math.min(1, this.time/FADE, (STAY - this.time)/FADE) * visible;
            if (alpha <= 0) return;
            const { time, date, product, agents } = this.info;
            const size = Math.max(12, Math.min(17, this.height/75)), line = size*1.65, gap = size*1.3;
            const font = (weight, scale = 1) => { ctx.font = `${weight} ${Math.round(size*scale)}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`; };
            const measure = text => ctx.measureText(text).width;
            ctx.save();
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            font(300, 2.1);
            const timeWidth = measure(time);
            font(400);
            const names = Math.max(0, ...agents.map(row => measure(row.name)));
            const text = cell => cell ? `${cell.label} ${cell.value}%` : '';
            const columns = [0, 1].map(i => Math.max(0, ...agents.map(row => measure(text(row.cells[i])))));
            const table = agents.length ? names + columns.reduce((sum, w) => sum + (w ? w + gap : 0), 0) : 0;
            const boxWidth = Math.max(timeWidth + gap*0.7 + measure(date), measure(product), table);
            const boxHeight = size*2.5 + line*(1 + agents.length) + (agents.length ? size*0.5 : 0);
            const pad = size, margin = Math.max(28, Math.min(this.width, this.height)*0.045);
            const left = this.corner % 2 ? this.width - margin - boxWidth - pad : margin + pad;
            let y = this.corner < 2 ? margin + pad : this.height - margin - pad - boxHeight;
            // 淡淡的暗底，数字雨和星云上也看得清
            ctx.globalAlpha = alpha*0.72;
            ctx.fillStyle = '#02060c';
            ctx.beginPath();
            ctx.roundRect(left - pad, y - pad*0.7, boxWidth + pad*2, boxHeight + pad*1.4, size*0.8);
            ctx.fill();
            ctx.globalAlpha = alpha*0.82;
            y += size*1.15;
            font(300, 2.1);
            ctx.fillStyle = '#f2f8ff';
            ctx.fillText(time, left, y);
            font(400);
            ctx.fillStyle = '#c3d2e2';
            ctx.fillText(date, left + timeWidth + gap*0.7, y + size*0.35);
            y += size*1.35 + line/2;
            ctx.fillStyle = '#8fa3b8';
            ctx.fillText(product, left, y);
            y += size*0.5;
            for (const row of agents) {
                y += line;
                ctx.fillStyle = '#c3d2e2';
                ctx.fillText(row.name, left, y);
                let x = left + names + gap;
                row.cells.forEach((cell, i) => {
                    if (cell) {
                        ctx.fillStyle = cell.value <= 10 ? '#ff9b8a' : cell.value <= 25 ? '#ffd08a' : '#9fe3c4';
                        ctx.fillText(text(cell), x, y);
                    }
                    if (columns[i]) x += columns[i] + gap;
                });
            }
            ctx.restore();
        }
    }
    if (typeof module !== 'undefined') module.exports = { Corner, content, STAY, FADE };
    else window.NightwatchCorner = { Corner, content };
})();
