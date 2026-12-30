// 首页对话附件的鼠标轨迹隐蔽信道接收与还原模块（增强版）：
// 1. ECDH (P-256) 临时密钥协商 + HKDF-SHA256 派生三路密钥（AES-256-GCM 密文、全帧白化掩码、PRNG 跳点序列）
// 2. PRNG 密钥驱动跳点隐写（仅对有效载荷点提取比特，自然噪声掩护点自动跳过）
// 3. Hamming(7,4) 前向纠错码（单比特坐标篡改实时自动定位并修复，记录纠错统计）
// 4. 全帧白化（连 ST 帧头魔数与 CRC32 一并白化，消除固定字节指纹）
// 5. 序列缺失检测（支持微帧/批次丢包后精准从 missingSeq 重传）与非 HTTPS FNV-XOR 降级兼容
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { getTenantId } = require('./tenant-context');

const FRAME_MAGIC_0 = 0x53; // 'S'
const FRAME_MAGIC_1 = 0x54; // 'T'
const HEADER_SIZE = 9;      // MAGIC(2) + FLAGS(1) + META_LEN(2 BE) + PAYLOAD_LEN(4 BE)
const CRC_SIZE = 4;         // IEEE 802.3 CRC32(4 BE)

const FLAG_FILE = 1;
const FLAG_ENCRYPTED_AES = 2;
const FLAG_GZIP = 4;
const FLAG_ENCRYPTED_FNV = 8;
const FLAG_ECDH_KEY = 16;

const MODES = {
    direct: { name: 'direct', bitsPerPoint: 20, bitsPerAxis: 10 },
    lsb4: { name: 'lsb4', bitsPerPoint: 4, bitsPerAxis: 2 },
    lsb2: { name: 'lsb2', bitsPerPoint: 2, bitsPerAxis: 1 }
};

const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_FRAME_BYTES = 24 * 1024 * 1024;
const MAX_META_BYTES = 8 * 1024;
const MAX_POINTS_PER_BATCH = 40000;
const MAX_SESSIONS_PER_OWNER = 8;
const TTL = 10 * 60 * 1000;
const SKIP_CARRIER_THRESHOLD = 62; // ~62% 载体点，~38% 纯自然掩护点

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
        crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

// 确定性 SplitMix32（前后端逐字节一致，用于全帧白化与 PRNG 跳点调度）
function createSplitMix32(seedUint32) {
    let state = seedUint32 >>> 0;
    return function nextUint32() {
        state = (state + 0x9e3779b9) >>> 0;
        let z = state;
        z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
        z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
        return (z ^ (z >>> 16)) >>> 0;
    };
}

function seedFromBuffer(buf, fallback = 0x53542026) {
    if (!buf || buf.length < 4) return fallback >>> 0;
    return ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
}

// Hamming(7,4) 编码与单比特纠错解码：码字布局 [p1, p2, d3, p4, d2, d1, d0] (MSB -> LSB)
function encodeHamming74(nibble) {
    const d3 = (nibble >>> 3) & 1;
    const d2 = (nibble >>> 2) & 1;
    const d1 = (nibble >>> 1) & 1;
    const d0 = nibble & 1;
    const p1 = d3 ^ d2 ^ d0;
    const p2 = d3 ^ d1 ^ d0;
    const p4 = d2 ^ d1 ^ d0;
    return (p1 << 6) | (p2 << 5) | (d3 << 4) | (p4 << 3) | (d2 << 2) | (d1 << 1) | d0;
}

function decodeHamming74(code7) {
    const b1 = (code7 >>> 6) & 1; // p1 (pos 1)
    const b2 = (code7 >>> 5) & 1; // p2 (pos 2)
    const b3 = (code7 >>> 4) & 1; // d3 (pos 3)
    const b4 = (code7 >>> 3) & 1; // p4 (pos 4)
    const b5 = (code7 >>> 2) & 1; // d2 (pos 5)
    const b6 = (code7 >>> 1) & 1; // d1 (pos 6)
    const b7 = code7 & 1;         // d0 (pos 7)

    const s1 = b1 ^ b3 ^ b5 ^ b7;
    const s2 = b2 ^ b3 ^ b6 ^ b7;
    const s4 = b4 ^ b5 ^ b6 ^ b7;
    const syndrome = s1 | (s2 << 1) | (s4 << 2);

    let fixed = code7 & 0x7F;
    let corrected = false;
    if (syndrome >= 1 && syndrome <= 7) {
        fixed ^= (1 << (7 - syndrome));
        corrected = true;
    }

    const d3 = (fixed >>> 4) & 1;
    const d2 = (fixed >>> 2) & 1;
    const d1 = (fixed >>> 1) & 1;
    const d0 = fixed & 1;
    return { nibble: (d3 << 3) | (d2 << 2) | (d1 << 1) | d0, corrected, syndrome };
}

function fnvHashBytes(password, length) {
    const keyBytes = Buffer.from(String(password || 'default'), 'utf8');
    const out = Buffer.allocUnsafe(length);
    let h1 = 0x811c9dc5;
    for (let i = 0; i < keyBytes.length; i++) {
        h1 ^= keyBytes[i];
        h1 = Math.imul(h1, 0x01000193) >>> 0;
    }
    for (let i = 0; i < length; i++) {
        h1 ^= (i & 0xFF) ^ keyBytes[i % keyBytes.length];
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        out[i] = (h1 >>> 16) & 0xFF;
    }
    return out;
}

function deriveEcdhSessionKeys(sharedSecret, salt) {
    const aesKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from('dc-traj-aes-v2'), 32));
    const whitenKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from('dc-traj-whiten-v2'), 8));
    const prngKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from('dc-traj-prng-v2'), 8));
    return {
        aesKey,
        whitenSeed: seedFromBuffer(whitenKey),
        prngSeed: seedFromBuffer(prngKey)
    };
}

function decryptAesGcmWithRawKey(encBytes, aesKey) {
    if (encBytes.length < 12 + 16) fail('密文长度不足', 400, 'TRAJECTORY_DECRYPT_FAILED');
    const iv = encBytes.subarray(0, 12);
    const authTag = encBytes.subarray(encBytes.length - 16);
    const ciphertext = encBytes.subarray(12, encBytes.length - 16);
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
        decipher.setAuthTag(authTag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (_) {
        fail('ECDH AES-256-GCM 解密鉴权失败（密文或密钥已被破坏）', 400, 'TRAJECTORY_DECRYPT_FAILED');
    }
}

function decryptAesGcmWithPassphrase(encBytes, passphrase) {
    if (encBytes.length < 16 + 12 + 16) fail('密文长度不足', 400, 'TRAJECTORY_DECRYPT_FAILED');
    const salt = encBytes.subarray(0, 16);
    const iv = encBytes.subarray(16, 28);
    const authTag = encBytes.subarray(encBytes.length - 16);
    const ciphertext = encBytes.subarray(28, encBytes.length - 16);
    try {
        const key = crypto.pbkdf2Sync(Buffer.from(String(passphrase || ''), 'utf8'), salt, 10000, 32, 'sha256');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (_) {
        fail('AES-256-GCM 解密鉴权失败（密钥不一致或密文已被篡改）', 400, 'TRAJECTORY_DECRYPT_FAILED');
    }
}

function decryptFnvXor(encBytes, passphrase) {
    if (encBytes.length < 4) fail('密文长度不足', 400, 'TRAJECTORY_DECRYPT_FAILED');
    const expectedTag = fnvHashBytes(`${passphrase || ''}:tag`, 4);
    for (let i = 0; i < 4; i++) {
        if (encBytes[i] !== expectedTag[i]) fail('FNV-XOR 口令鉴权失败', 400, 'TRAJECTORY_DECRYPT_FAILED');
    }
    const cipher = encBytes.subarray(4);
    const stream = fnvHashBytes(passphrase || '', cipher.length);
    const out = Buffer.allocUnsafe(cipher.length);
    for (let i = 0; i < cipher.length; i++) out[i] = cipher[i] ^ stream[i];
    return out;
}

const sessions = new Map();

function fail(message, status = 400, code = 'TRAJECTORY_UPLOAD_INVALID', extra = {}) {
    throw Object.assign(new Error(message), { status, statusCode: status, code, ...extra });
}

function cleanup() {
    const now = Date.now();
    for (const [id, session] of sessions) {
        if (session.expiresAt < now) sessions.delete(id);
    }
}
setInterval(cleanup, 60000).unref();

function sessionKey(owner) {
    return `${getTenantId()}::${owner}`;
}

function createSession({ uploadId, owner, modeCfg, passphrase = '', aesKey = null, whiten = false, whitenSeed = 0, fec = false, skipStego = false, prngSeed = 0, ecdh = false }) {
    const key = sessionKey(owner);
    if ([...sessions.values()].filter(s => s.key === key).length >= MAX_SESSIONS_PER_OWNER) {
        fail('未完成的轨迹上传过多，请稍后再试', 429, 'TRAJECTORY_TOO_MANY_SESSIONS');
    }
    const session = {
        uploadId,
        key,
        owner,
        tenant: getTenantId(),
        mode: modeCfg.name,
        bitsPerAxis: modeCfg.bitsPerAxis,
        bitsPerPoint: modeCfg.bitsPerPoint,
        passphrase,
        aesKey,
        ecdh: Boolean(ecdh),
        whiten: Boolean(whiten),
        whitenPrng: whiten ? createSplitMix32(whitenSeed || 0x53542026) : null,
        fec: Boolean(fec),
        fecNibbleHigh: -1,
        fecCorrectedBits: 0,
        fecBlocks: 0,
        skipStego: Boolean(skipStego),
        skipPrng: skipStego ? createSplitMix32(prngSeed || 0x736b6970) : null,
        nextSeq: 0,
        bitAcc: 0,
        bitCount: 0,
        chunks: [],
        currentBuf: Buffer.allocUnsafe(65536),
        currentBufOffset: 0,
        byteLength: 0,
        header: null,
        receivedPoints: 0,
        carrierPoints: 0,
        decoyPoints: 0,
        lastResponse: null,
        expiresAt: Date.now() + TTL
    };
    sessions.set(uploadId, session);
    return session;
}

/**
 * ECDH (P-256) 握手：双方仅交换临时公钥，在本地派生 AES-256-GCM、全帧白化及 PRNG 跳点密钥。
 */
function handshake(body, owner) {
    cleanup();
    const { clientPublicKey, mode = 'lsb4', fec = false, whiten = false, skipStego = false } = body || {};
    const modeCfg = MODES[mode];
    if (!modeCfg) fail('不支持的轨迹编码模式');
    if (typeof clientPublicKey !== 'string' || clientPublicKey.length < 40 || clientPublicKey.length > 256) {
        fail('无效的 ECDH 客户端公钥', 400, 'TRAJECTORY_HANDSHAKE_INVALID');
    }
    let clientPubBuf;
    try {
        clientPubBuf = Buffer.from(clientPublicKey, 'base64url');
    } catch (_) {
        fail('ECDH 公钥解码失败', 400, 'TRAJECTORY_HANDSHAKE_INVALID');
    }
    if (clientPubBuf.length !== 65 || clientPubBuf[0] !== 0x04) {
        fail('ECDH 公钥必须为 P-256 未压缩格式（65 字节）', 400, 'TRAJECTORY_HANDSHAKE_INVALID');
    }

    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    let sharedSecret;
    try {
        sharedSecret = ecdh.computeSecret(clientPubBuf);
    } catch (_) {
        fail('ECDH 共享密钥派生失败', 400, 'TRAJECTORY_HANDSHAKE_INVALID');
    }

    const salt = crypto.randomBytes(16);
    const derived = deriveEcdhSessionKeys(sharedSecret, salt);
    const uploadId = crypto.randomBytes(16).toString('hex');

    createSession({
        uploadId,
        owner,
        modeCfg,
        aesKey: derived.aesKey,
        whiten: Boolean(whiten),
        whitenSeed: derived.whitenSeed,
        fec: Boolean(fec),
        skipStego: Boolean(skipStego),
        prngSeed: derived.prngSeed,
        ecdh: true
    });

    return {
        uploadId,
        serverPublicKey: ecdh.getPublicKey().toString('base64url'),
        hkdfSalt: salt.toString('base64url'),
        handshake: {
            curve: 'P-256',
            kdf: 'HKDF-SHA256',
            cipher: 'AES-256-GCM',
            mode: modeCfg.name,
            fec: Boolean(fec),
            whiten: Boolean(whiten),
            skipStego: Boolean(skipStego)
        }
    };
}

function pushByte(session, rawByte) {
    if (session.header && session.byteLength >= session.header.totalFrameBytes) return;
    if (session.byteLength >= MAX_FRAME_BYTES) {
        sessions.delete(session.uploadId);
        fail('轨迹数据帧超过 24MB 上限', 413, 'TRAJECTORY_FRAME_TOO_LARGE');
    }
    const byteVal = session.whitenPrng ? ((rawByte ^ (session.whitenPrng() & 0xFF)) & 0xFF) : (rawByte & 0xFF);
    if (session.currentBufOffset >= session.currentBuf.length) {
        session.chunks.push(session.currentBuf);
        session.currentBuf = Buffer.allocUnsafe(65536);
        session.currentBufOffset = 0;
    }
    session.currentBuf[session.currentBufOffset++] = byteVal;
    session.byteLength++;

    if (!session.header && session.byteLength === HEADER_SIZE) {
        const hdr = session.currentBuf.subarray(0, HEADER_SIZE);
        if (hdr[0] !== FRAME_MAGIC_0 || hdr[1] !== FRAME_MAGIC_1) {
            sessions.delete(session.uploadId);
            fail('帧头 MAGIC 校验失败，坐标信道已损坏', 400, 'TRAJECTORY_MAGIC_INVALID');
        }
        const flags = hdr[2];
        const metaLen = hdr.readUInt16BE(3);
        const payloadLen = hdr.readUInt32BE(5);
        if (metaLen > MAX_META_BYTES) {
            sessions.delete(session.uploadId);
            fail('轨迹帧元数据长度异常', 400, 'TRAJECTORY_HEADER_INVALID');
        }
        const totalFrameBytes = HEADER_SIZE + metaLen + payloadLen + CRC_SIZE;
        if (totalFrameBytes > MAX_FRAME_BYTES) {
            sessions.delete(session.uploadId);
            fail('文件超过 20MB 限制', 413, 'AGENT_UPLOAD_TOO_LARGE');
        }
        session.header = {
            flags,
            isFile: (flags & FLAG_FILE) !== 0,
            isEncryptedAes: (flags & FLAG_ENCRYPTED_AES) !== 0,
            isGzip: (flags & FLAG_GZIP) !== 0,
            isEncryptedFnv: (flags & FLAG_ENCRYPTED_FNV) !== 0,
            isEcdhKey: (flags & FLAG_ECDH_KEY) !== 0,
            metaLen,
            payloadLen,
            totalFrameBytes
        };
    }
}

function feedChannelBits(session, value, width) {
    let bitAcc = (session.bitAcc << width) | value;
    let bitCount = session.bitCount + width;

    if (session.fec) {
        while (bitCount >= 7) {
            bitCount -= 7;
            const code7 = (bitAcc >>> bitCount) & 0x7F;
            bitAcc &= (1 << bitCount) - 1;
            if (session.header && session.byteLength >= session.header.totalFrameBytes) continue;
            const decoded = decodeHamming74(code7);
            session.fecBlocks++;
            if (decoded.corrected) session.fecCorrectedBits++;
            if (session.fecNibbleHigh < 0) {
                session.fecNibbleHigh = decoded.nibble;
            } else {
                const byteVal = (session.fecNibbleHigh << 4) | decoded.nibble;
                session.fecNibbleHigh = -1;
                pushByte(session, byteVal);
            }
        }
    } else {
        while (bitCount >= 8) {
            bitCount -= 8;
            const byteVal = (bitAcc >>> bitCount) & 0xFF;
            bitAcc &= (1 << bitCount) - 1;
            pushByte(session, byteVal);
        }
    }

    session.bitAcc = bitAcc;
    session.bitCount = bitCount;
}

function receive(body, owner) {
    cleanup();
    const { uploadId, seq, mode, coords, passphrase, cancel, fec, whiten, skipStego, whitenSeed, prngSeed } = body || {};
    if (typeof uploadId !== 'string' || !/^[a-f0-9]{32}$/.test(uploadId)) fail('上传标识无效');

    if (cancel === true) {
        const existing = sessions.get(uploadId);
        if (existing && existing.tenant === getTenantId() && existing.owner === owner) {
            sessions.delete(uploadId);
        }
        return { uploadId, cancelled: true };
    }

    if (!Number.isInteger(seq) || seq < 0) fail('批次序号无效');
    if (!Array.isArray(coords) || coords.length === 0 || coords.length % 2 !== 0) {
        fail('坐标序列格式无效');
    }
    const pointCount = coords.length / 2;
    if (pointCount > MAX_POINTS_PER_BATCH) fail('单批坐标点数超出上限', 413, 'TRAJECTORY_BATCH_TOO_LARGE');

    let session = sessions.get(uploadId);
    if (seq === 0 && !session) {
        const modeCfg = MODES[mode];
        if (!modeCfg) fail('不支持的轨迹编码模式');
        const passStr = typeof passphrase === 'string' ? passphrase.slice(0, 256) : '';
        const derivedWhitenSeed = Number.isInteger(whitenSeed) ? (whitenSeed >>> 0) : seedFromBuffer(fnvHashBytes(`${passStr}:whiten`, 4));
        const derivedPrngSeed = Number.isInteger(prngSeed) ? (prngSeed >>> 0) : seedFromBuffer(fnvHashBytes(`${passStr}:skip`, 4));
        session = createSession({
            uploadId,
            owner,
            modeCfg,
            passphrase: passStr,
            whiten: Boolean(whiten),
            whitenSeed: derivedWhitenSeed,
            fec: Boolean(fec),
            skipStego: Boolean(skipStego),
            prngSeed: derivedPrngSeed,
            ecdh: false
        });
    }

    if (!session || session.tenant !== getTenantId() || session.owner !== owner) {
        fail('轨迹上传会话不存在或已过期，请重新上传', 404, 'TRAJECTORY_SESSION_EXPIRED');
    }

    // 幂等重传保护
    if (seq === session.nextSeq - 1 && session.lastResponse) {
        session.expiresAt = Date.now() + TTL;
        return session.lastResponse;
    }
    // 丢包/乱序检测：明确告知客户端缺口序号，触发自动补发
    if (seq !== session.nextSeq) {
        fail(`批次序号不连续（期望 ${session.nextSeq}，收到 ${seq}）`, 409, 'TRAJECTORY_SEQ_GAP', {
            missingSeq: session.nextSeq
        });
    }

    const { bitsPerAxis } = session;
    const axisMask = (1 << bitsPerAxis) - 1;

    for (let i = 0; i < coords.length; i += 2) {
        const x = coords[i];
        const y = coords[i + 1];
        if (!Number.isInteger(x) || x < 0 || x > 1023 || !Number.isInteger(y) || y < 0 || y > 1023) {
            sessions.delete(uploadId);
            fail('坐标值超出 0..1023 逻辑像素空间', 400, 'TRAJECTORY_COORD_INVALID');
        }

        session.receivedPoints++;
        if (session.header && session.byteLength >= session.header.totalFrameBytes) continue;

        if (session.skipPrng) {
            const roll = session.skipPrng() % 100;
            if (roll >= SKIP_CARRIER_THRESHOLD) {
                session.decoyPoints++;
                continue;
            }
        }
        session.carrierPoints++;

        feedChannelBits(session, x & axisMask, bitsPerAxis);
        feedChannelBits(session, y & axisMask, bitsPerAxis);
    }

    session.nextSeq = seq + 1;
    session.expiresAt = Date.now() + TTL;

    const done = Boolean(session.header && session.byteLength >= session.header.totalFrameBytes);
    const response = {
        uploadId,
        seq,
        mode: session.mode,
        receivedPoints: session.receivedPoints,
        carrierPoints: session.carrierPoints,
        decoyPoints: session.decoyPoints,
        receivedBytes: session.byteLength,
        totalFrameBytes: session.header ? session.header.totalFrameBytes : null,
        headerParsed: Boolean(session.header),
        fecCorrectedBits: session.fecCorrectedBits,
        done
    };
    session.lastResponse = response;
    return response;
}

function assemble(uploadId, owner) {
    const session = sessions.get(uploadId);
    if (!session || session.tenant !== getTenantId() || session.owner !== owner) {
        fail('轨迹上传会话不存在或已过期，请重新上传', 404, 'TRAJECTORY_SESSION_EXPIRED');
    }
    const hdr = session.header;
    if (!hdr || session.byteLength < hdr.totalFrameBytes) {
        fail('坐标轨迹数据尚未接收完整', 409, 'TRAJECTORY_UPLOAD_INCOMPLETE');
    }

    const parts = session.chunks.slice();
    if (session.currentBufOffset > 0) parts.push(session.currentBuf.subarray(0, session.currentBufOffset));
    const fullFrame = Buffer.concat(parts, session.byteLength).subarray(0, hdr.totalFrameBytes);
    const bodyLen = hdr.totalFrameBytes - CRC_SIZE;

    const expectedCrc = fullFrame.readUInt32BE(bodyLen);
    const actualCrc = crc32(fullFrame.subarray(0, bodyLen));
    if (expectedCrc !== actualCrc) {
        sessions.delete(uploadId);
        const expHex = `0x${expectedCrc.toString(16).toUpperCase().padStart(8, '0')}`;
        const actHex = `0x${actualCrc.toString(16).toUpperCase().padStart(8, '0')}`;
        fail(`CRC32 校验失败：检测到坐标信道数据被篡改（期望 ${expHex}，实际 ${actHex}）`, 400, 'TRAJECTORY_CRC_MISMATCH', {
            expectedCrc: expHex,
            actualCrc: actHex,
            fecCorrectedBits: session.fecCorrectedBits
        });
    }

    let meta = {};
    try {
        meta = JSON.parse(fullFrame.subarray(HEADER_SIZE, HEADER_SIZE + hdr.metaLen).toString('utf8'));
    } catch (_) {
        sessions.delete(uploadId);
        fail('轨迹帧元数据解析失败', 400, 'TRAJECTORY_META_INVALID');
    }

    let payload = fullFrame.subarray(HEADER_SIZE + hdr.metaLen, bodyLen);
    if (hdr.isEncryptedAes) {
        if (hdr.isEcdhKey && session.aesKey) {
            payload = decryptAesGcmWithRawKey(payload, session.aesKey);
        } else {
            payload = decryptAesGcmWithPassphrase(payload, session.passphrase);
        }
    } else if (hdr.isEncryptedFnv) {
        payload = decryptFnvXor(payload, session.passphrase);
    }

    let buffer = payload;
    if (hdr.isGzip) {
        try {
            buffer = zlib.gunzipSync(payload, { maxOutputLength: MAX_TOTAL_BYTES });
        } catch (_) {
            sessions.delete(uploadId);
            fail('轨迹载荷解压失败，请重新上传', 400, 'TRAJECTORY_GUNZIP_FAILED');
        }
    }

    if (buffer.length > MAX_TOTAL_BYTES) {
        sessions.delete(uploadId);
        fail('文件超过 20MB', 413, 'AGENT_UPLOAD_TOO_LARGE');
    }

    const summary = {
        mode: session.mode,
        totalPoints: session.receivedPoints,
        carrierPoints: session.carrierPoints,
        decoyPoints: session.decoyPoints,
        totalFrameBytes: hdr.totalFrameBytes,
        crc32: `0x${actualCrc.toString(16).toUpperCase().padStart(8, '0')}`,
        encrypted: Boolean(hdr.isEncryptedAes || hdr.isEncryptedFnv),
        ecdh: session.ecdh,
        whiten: session.whiten,
        fec: session.fec,
        fecCorrectedBits: session.fecCorrectedBits,
        skipStego: session.skipStego,
        cipher: hdr.isEncryptedAes ? (session.ecdh ? 'ECDH+AES-256-GCM' : 'AES-256-GCM') : (hdr.isEncryptedFnv ? 'FNV-XOR' : 'plain'),
        gzip: Boolean(hdr.isGzip)
    };

    sessions.delete(uploadId);
    return {
        originalname: String(meta.name || 'trajectory-upload.bin').slice(0, 200),
        buffer,
        trajectory: summary
    };
}

/**
 * 离线日志验证：仅给定导出的纯坐标数组 [{t,x,y}] + 会话参数/派生密钥，完整独立还原文件元信息与内容预览。
 */
function verifyLog(body, owner) {
    const { points, mode = 'lsb4', fec = false, whiten = false, skipStego = false, aesKeyHex = '', passphrase = '', whitenSeed = 0, prngSeed = 0 } = body || {};
    const modeCfg = MODES[mode];
    if (!modeCfg) fail('不支持的轨迹编码模式');
    if (!Array.isArray(points) || !points.length) fail('缺少坐标日志点');
    const uploadId = crypto.randomBytes(16).toString('hex');
    const aesKey = typeof aesKeyHex === 'string' && /^[a-f0-9]{64}$/i.test(aesKeyHex) ? Buffer.from(aesKeyHex, 'hex') : null;
    createSession({
        uploadId,
        owner,
        modeCfg,
        passphrase: typeof passphrase === 'string' ? passphrase : '',
        aesKey,
        ecdh: Boolean(aesKey),
        whiten: Boolean(whiten),
        whitenSeed: Number(whitenSeed) >>> 0,
        fec: Boolean(fec),
        skipStego: Boolean(skipStego),
        prngSeed: Number(prngSeed) >>> 0
    });
    const flat = [];
    for (const pt of points) {
        if (Array.isArray(pt) && pt.length >= 2) {
            flat.push(Number(pt[0]), Number(pt[1]));
        } else if (pt && typeof pt === 'object') {
            flat.push(Number(pt.x), Number(pt.y));
        }
    }
    let seq = 0;
    for (let offset = 0; offset < flat.length; offset += MAX_POINTS_PER_BATCH * 2) {
        const chunk = flat.slice(offset, offset + MAX_POINTS_PER_BATCH * 2);
        const progress = receive({ uploadId, seq: seq++, coords: chunk }, owner);
        if (progress.done) break;
    }
    const restored = assemble(uploadId, owner);
    const isTextLike = /\.(txt|md|json|csv|log|js|ts|py|html|xml|yml|yaml|css|sql|sh)$/i.test(restored.originalname);
    return {
        verified: true,
        name: restored.originalname,
        size: restored.buffer.length,
        sha256: crypto.createHash('sha256').update(restored.buffer).digest('hex'),
        previewText: isTextLike ? restored.buffer.subarray(0, 2000).toString('utf8') : '',
        trajectory: restored.trajectory
    };
}

module.exports = {
    handshake,
    receive,
    assemble,
    verifyLog,
    crc32,
    fnvHashBytes,
    createSplitMix32,
    encodeHamming74,
    decodeHamming74,
    MODES,
    SKIP_CARRIER_THRESHOLD,
    FRAME_MAGIC_0,
    FRAME_MAGIC_1,
    HEADER_SIZE,
    CRC_SIZE,
    FLAG_FILE,
    FLAG_ENCRYPTED_AES,
    FLAG_GZIP,
    FLAG_ENCRYPTED_FNV,
    FLAG_ECDH_KEY,
    MAX_POINTS_PER_BATCH,
    MAX_TOTAL_BYTES,
    _sessions: sessions
};
