'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const adpcm = require('../backend/models/device-adpcm');
const { createMusicEncoder } = require('../backend/models/device-adpcm-music');

const RATE = 24000;
/** 一秒两下弹拨：几个低中频的音，高频里什么都没有。 */
const pluck = seconds => {
    const pcm = Buffer.alloc(seconds * RATE * 2);
    for (let i = 0; i < seconds * RATE; i++) {
        const t = i / RATE, near = t % 0.5;
        const value = Math.exp(-near * 6) * [660, 884, 992].reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * t), 0) * 1500 * Math.min(1, near * 100);
        pcm.writeInt16LE(Math.round(value), i * 2);
    }
    return pcm;
};
const decode = data => adpcm.decode(adpcm.createState(), data);
/** 误差里 5 kHz 以上的能量（简单的二次差分高通）。 */
const hiss = (pcm, heard) => {
    let sum = 0;
    const error = i => heard.readInt16LE(i * 2) - pcm.readInt16LE(i * 2);
    for (let i = 2; i < pcm.length / 2; i++) sum += (error(i) - 2 * error(i - 1) + error(i - 2)) ** 2;
    return 10 * Math.log10(sum / (pcm.length / 2));
};

test('music encoding decodes with the ordinary decoder and hisses far less', () => {
    const pcm = pluck(2);
    const plain = decode(adpcm.encode(adpcm.createState(), pcm)), better = decode(createMusicEncoder()(pcm, true));
    assert.equal(better.length, pcm.length);
    assert.ok(hiss(pcm, better) < hiss(pcm, plain) - 2.5, `${hiss(pcm, better)} vs ${hiss(pcm, plain)}`);
});

test('the result does not depend on how the audio is cut up', () => {
    const pcm = pluck(1), whole = createMusicEncoder()(pcm, true), encode = createMusicEncoder(), parts = [];
    for (let at = 0, size = 1; at < pcm.length; at += size, size = size * 7 % 4099) parts.push(encode(pcm.subarray(at, at + size)));
    parts.push(encode(Buffer.alloc(0), true));
    assert.deepEqual(Buffer.concat(parts), whole);
});

test('silence, loud noise, odd lengths and nothing at all', () => {
    assert.equal(createMusicEncoder()(Buffer.alloc(0), true).length, 0);
    assert.equal(createMusicEncoder()(Buffer.alloc(2 * 1001), true).length, 501);
    assert.ok(decode(createMusicEncoder()(Buffer.alloc(4000), true)).every(byte => byte < 16 || byte > 239), 'silence stays silent');
    const loud = Buffer.alloc(RATE * 2);
    for (let i = 0; i < RATE; i++) loud.writeInt16LE(i % 7 < 3 ? 32767 : -32768, i * 2);
    assert.equal(createMusicEncoder()(loud, true).length, RATE / 2);
});
