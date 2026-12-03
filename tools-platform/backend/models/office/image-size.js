// 读取 PNG / JPEG / GIF 的像素尺寸（只读文件头），用于在 PPT / Word 里按比例放图。
const fs = require('fs');

function imageSize(file) {
    const buf = fs.readFileSync(file);
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
        return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: 'png' };
    }
    if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') {
        return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), type: 'gif' };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
        let offset = 2;
        while (offset + 9 < buf.length) {
            if (buf[offset] !== 0xff) { offset += 1; continue; }
            const marker = buf[offset + 1];
            const length = buf.readUInt16BE(offset + 2);
            // SOF0–SOF15（除去 DHT C4、JPG C8、DAC CC）带图像尺寸
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
                return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5), type: 'jpg' };
            }
            offset += 2 + length;
        }
    }
    const error = new Error('只支持 PNG、JPG、GIF 图片');
    error.code = 'OFFICE_IMAGE_TYPE';
    throw error;
}

/** 在 box 内等比缩放居中，返回 { x, y, w, h } */
function containRect(size, box) {
    const ratio = Math.min(box.w / size.width, box.h / size.height);
    const w = size.width * ratio;
    const h = size.height * ratio;
    return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

module.exports = { imageSize, containRect };
