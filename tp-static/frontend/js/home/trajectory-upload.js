// Dragon Claw 实验性：鼠标轨迹隐蔽信道文件上传（完整加强版）
// 支持：ECDH-P256 密钥协商 + HKDF-SHA256、全帧白化、Hamming(7,4) FEC 自愈、PRNG 跳点掩护、
// 费茨定律拟人运动学、真实手滑 pointermove 寄生、实时异常评分、Wire 抓包视图、坐标日志导出与实验室联动。
(function () {
    'use strict';

    const ENABLED_KEY = 'dc_trajectory_upload_enabled';
    const CONFIG_KEY = 'dc_trajectory_upload_config';

    const FRAME_MAGIC_0 = 0x53; // 'S'
    const FRAME_MAGIC_1 = 0x54; // 'T'
    const HEADER_SIZE = 9;
    const CRC_SIZE = 4;
    const FLAG_FILE = 1;
    const FLAG_ENCRYPTED_AES = 2;
    const FLAG_GZIP = 4;
    const FLAG_ENCRYPTED_FNV = 8;
    const FLAG_ECDH_KEY = 16;
    const SKIP_CARRIER_THRESHOLD = 62;

    const MODES = {
        direct: {
            id: 'direct',
            zh: '直接坐标映射',
            en: 'Direct Coord Map',
            pillZh: '20b 映射',
            pillEn: '20b Map',
            hint: '20 bit/点 · 高速',
            bitsPerPoint: 20,
            bitsPerAxis: 10,
            isLSB: false
        },
        lsb4: {
            id: 'lsb4',
            zh: 'LSB 轨迹隐写 4-bit',
            en: 'LSB Stego 4-bit',
            pillZh: 'LSB 4b',
            pillEn: 'LSB 4b',
            hint: '4 bit/点 · ±3px',
            bitsPerPoint: 4,
            bitsPerAxis: 2,
            isLSB: true
        },
        lsb2: {
            id: 'lsb2',
            zh: 'LSB 轨迹隐写 2-bit',
            en: 'LSB Stego 2-bit',
            pillZh: 'LSB 2b',
            pillEn: 'LSB 2b',
            hint: '2 bit/点 · ±1px',
            bitsPerPoint: 2,
            bitsPerAxis: 1,
            isLSB: true
        }
    };

    const MAX_POINTS_PER_BATCH = 20000;
    const LSB2_MAX_FRAME_BYTES = 160 * 1024;
    const LSB4_MAX_FRAME_BYTES = 420 * 1024;
    const MAX_LOG_POINTS = 120000;

    const textEncoder = new TextEncoder();
    const textDecoder = new TextDecoder('utf-8');
    const hasSubtleCrypto = Boolean(window.crypto && window.crypto.subtle);
    const en = () => window.ToolsI18n?.getLanguage?.() === 'en-US';
    const tx = (zh, english) => (en() ? english : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    // ── 共享基础算法（与服务端 chat-upload-trajectory.js 逐比特一致）──
    const CRC_TABLE = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[i] = c >>> 0;
    }
    function crc32(bytes) {
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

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

    function seedFromBytes(bytes, fallback = 0x53542026) {
        if (!bytes || bytes.length < 4) return fallback >>> 0;
        return ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    }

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
        const b1 = (code7 >>> 6) & 1;
        const b2 = (code7 >>> 5) & 1;
        const b3 = (code7 >>> 4) & 1;
        const b4 = (code7 >>> 3) & 1;
        const b5 = (code7 >>> 2) & 1;
        const b6 = (code7 >>> 1) & 1;
        const b7 = code7 & 1;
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
        return {
            nibble: (((fixed >>> 4) & 1) << 3) | (((fixed >>> 2) & 1) << 2) | (((fixed >>> 1) & 1) << 1) | (fixed & 1),
            corrected,
            syndrome
        };
    }

    function fnvHashBytes(password, length) {
        const keyBytes = textEncoder.encode(password || 'default');
        const out = new Uint8Array(length);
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

    function bytesToBase64Url(bytes) {
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function base64UrlToBytes(str) {
        const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str || '').length + 3) % 4);
        const bin = atob(padded);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function bytesToHex(bytes) {
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    function hexToBytes(hex) {
        const clean = String(hex || '').replace(/[^a-f0-9]/gi, '');
        const out = new Uint8Array(Math.floor(clean.length / 2));
        for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
        return out;
    }

    function randomHex(byteLen) {
        const bytes = new Uint8Array(byteLen);
        if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
        else for (let i = 0; i < byteLen; i++) bytes[i] = Math.floor(Math.random() * 256);
        return bytesToHex(bytes);
    }

    function formatBytes(n) {
        if (n < 1024) return `${n} B`;
        if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
        return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    }

    function toBin10(n) {
        return (n & 1023).toString(2).padStart(10, '0');
    }

    // ── 配置读写 ──
    function isEnabled() {
        try { return localStorage.getItem(ENABLED_KEY) === '1'; } catch { return false; }
    }
    function setEnabled(next) {
        try { localStorage.setItem(ENABLED_KEY, next ? '1' : '0'); } catch { /* ignore */ }
        window.dispatchEvent(new CustomEvent('dragon-claw:trajectory-config', { detail: { enabled: Boolean(next), config: getConfig() } }));
        return Boolean(next);
    }
    function getConfig() {
        const defaults = {
            mode: 'lsb4',
            driver: 'auto',     // 'auto' (费茨定律拟人) | 'hand' (真实手滑寄生)
            encrypt: true,
            fec: true,
            whiten: true,
            skipStego: true,
            speed: 'visual'
        };
        try {
            const parsed = JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}');
            return {
                mode: MODES[parsed.mode] ? parsed.mode : defaults.mode,
                driver: parsed.driver === 'hand' ? 'hand' : 'auto',
                encrypt: parsed.encrypt !== false,
                fec: parsed.fec !== false,
                whiten: parsed.whiten !== false,
                skipStego: parsed.skipStego !== false,
                speed: parsed.speed === 'turbo' ? 'turbo' : 'visual'
            };
        } catch {
            return defaults;
        }
    }
    function setConfig(patch) {
        const next = { ...getConfig(), ...(patch || {}) };
        if (!MODES[next.mode]) next.mode = 'lsb4';
        next.driver = next.driver === 'hand' ? 'hand' : 'auto';
        next.encrypt = next.encrypt !== false;
        next.fec = next.fec !== false;
        next.whiten = next.whiten !== false;
        next.skipStego = next.skipStego !== false;
        next.speed = next.speed === 'turbo' ? 'turbo' : 'visual';
        try { localStorage.setItem(CONFIG_KEY, JSON.stringify(next)); } catch { /* ignore */ }
        window.dispatchEvent(new CustomEvent('dragon-claw:trajectory-config', { detail: { enabled: isEnabled(), config: next } }));
        return next;
    }
    function getModePill(modeId) {
        const cfg = MODES[modeId] || MODES.lsb4;
        return en() ? cfg.pillEn : cfg.pillZh;
    }

    // ── ECDH (P-256) + HKDF-SHA256 协商 ──
    async function performEcdhHandshake({ mode, fec, whiten, skipStego, authHeaders = {} }) {
        if (!hasSubtleCrypto) return null;
        try {
            const keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
            const clientPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
            const res = await fetch('/api/ai/uploads/trajectory/handshake', {
                method: 'POST',
                headers: { ...authHeaders, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    clientPublicKey: bytesToBase64Url(clientPubRaw),
                    mode,
                    fec: Boolean(fec),
                    whiten: Boolean(whiten),
                    skipStego: Boolean(skipStego)
                })
            });
            if (!res.ok) return null;
            const data = await res.json();
            if (!data?.uploadId || !data?.serverPublicKey || !data?.hkdfSalt) return null;

            const serverPubBytes = base64UrlToBytes(data.serverPublicKey);
            const serverPubKey = await crypto.subtle.importKey('raw', serverPubBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
            const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: serverPubKey }, keyPair.privateKey, 256);
            const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveBits']);
            const saltBytes = base64UrlToBytes(data.hkdfSalt);

            const aesKeyRaw = new Uint8Array(await crypto.subtle.deriveBits(
                { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: textEncoder.encode('dc-traj-aes-v2') },
                hkdfBase, 256
            ));
            const whitenBytes = new Uint8Array(await crypto.subtle.deriveBits(
                { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: textEncoder.encode('dc-traj-whiten-v2') },
                hkdfBase, 64
            ));
            const prngBytes = new Uint8Array(await crypto.subtle.deriveBits(
                { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: textEncoder.encode('dc-traj-prng-v2') },
                hkdfBase, 64
            ));
            const aesCryptoKey = await crypto.subtle.importKey('raw', aesKeyRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

            return {
                uploadId: data.uploadId,
                ecdh: true,
                aesCryptoKey,
                aesKeyHex: bytesToHex(aesKeyRaw),
                whitenSeed: seedFromBytes(whitenBytes),
                prngSeed: seedFromBytes(prngBytes),
                serverPubShort: data.serverPublicKey.slice(0, 10)
            };
        } catch {
            return null;
        }
    }

    // ── 帧构建 + 全帧白化 + Hamming(7,4) FEC ──
    async function maybeGzip(rawBytes) {
        if (typeof CompressionStream !== 'function' || rawBytes.length < 256) {
            return { bytes: rawBytes, gzip: false };
        }
        try {
            const stream = new Response(new Blob([rawBytes]).stream().pipeThrough(new CompressionStream('gzip')));
            const zipped = new Uint8Array(await stream.arrayBuffer());
            if (zipped.length < rawBytes.length) return { bytes: zipped, gzip: true };
        } catch { /* fall back to raw */ }
        return { bytes: rawBytes, gzip: false };
    }

    async function encryptWithEcdhKey(plainBytes, aesCryptoKey) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const cipherBytes = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesCryptoKey, plainBytes));
        const out = new Uint8Array(iv.length + cipherBytes.length);
        out.set(iv, 0);
        out.set(cipherBytes, iv.length);
        return { bytes: out, flag: FLAG_ENCRYPTED_AES | FLAG_ECDH_KEY, cipher: 'ECDH+AES-256-GCM' };
    }

    async function encryptWithPassphrase(plainBytes, passphrase) {
        if (hasSubtleCrypto) {
            const salt = crypto.getRandomValues(new Uint8Array(16));
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const baseKey = await crypto.subtle.importKey('raw', textEncoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
            const aesKey = await crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' },
                baseKey,
                { name: 'AES-GCM', length: 256 },
                false,
                ['encrypt']
            );
            const cipherBytes = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes));
            const out = new Uint8Array(salt.length + iv.length + cipherBytes.length);
            out.set(salt, 0);
            out.set(iv, salt.length);
            out.set(cipherBytes, salt.length + iv.length);
            return { bytes: out, flag: FLAG_ENCRYPTED_AES, cipher: 'AES-256-GCM' };
        }
        const tag = fnvHashBytes(`${passphrase}:tag`, 4);
        const stream = fnvHashBytes(passphrase, plainBytes.length);
        const out = new Uint8Array(4 + plainBytes.length);
        out.set(tag, 0);
        for (let i = 0; i < plainBytes.length; i++) out[4 + i] = plainBytes[i] ^ stream[i];
        return { bytes: out, flag: FLAG_ENCRYPTED_FNV, cipher: 'FNV-XOR' };
    }

    async function buildTrajectoryFrame(file, { encrypt = true, ecdhSession = null, whiten = false, whitenSeed = 0 } = {}) {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const { bytes: prepared, gzip } = await maybeGzip(rawBytes);
        let payloadBytes = prepared;
        let encFlag = 0;
        let cipher = 'plain';
        let passphrase = '';

        if (encrypt) {
            if (ecdhSession?.aesCryptoKey) {
                const enc = await encryptWithEcdhKey(prepared, ecdhSession.aesCryptoKey);
                payloadBytes = enc.bytes;
                encFlag = enc.flag;
                cipher = enc.cipher;
            } else {
                passphrase = `dc-${randomHex(12)}`;
                const enc = await encryptWithPassphrase(prepared, passphrase);
                payloadBytes = enc.bytes;
                encFlag = enc.flag;
                cipher = enc.cipher;
            }
        }

        const metaBytes = textEncoder.encode(JSON.stringify({
            name: file.name || 'file.bin',
            mime: file.type || 'application/octet-stream',
            size: rawBytes.length
        }));
        const flags = FLAG_FILE | encFlag | (gzip ? FLAG_GZIP : 0);
        const bodyLen = HEADER_SIZE + metaBytes.length + payloadBytes.length;
        const frame = new Uint8Array(bodyLen + CRC_SIZE);
        const view = new DataView(frame.buffer);
        frame[0] = FRAME_MAGIC_0;
        frame[1] = FRAME_MAGIC_1;
        frame[2] = flags;
        view.setUint16(3, metaBytes.length, false);
        view.setUint32(5, payloadBytes.length, false);
        frame.set(metaBytes, HEADER_SIZE);
        frame.set(payloadBytes, HEADER_SIZE + metaBytes.length);
        const crcVal = crc32(frame.subarray(0, bodyLen));
        view.setUint32(bodyLen, crcVal, false);

        const resolvedWhitenSeed = ecdhSession?.whitenSeed || whitenSeed || seedFromBytes(fnvHashBytes(`${passphrase || 'dc'}:whiten`, 4));
        const wireFrame = new Uint8Array(frame.length);
        if (whiten) {
            const prng = createSplitMix32(resolvedWhitenSeed);
            for (let i = 0; i < frame.length; i++) wireFrame[i] = frame[i] ^ (prng() & 0xFF);
        } else {
            wireFrame.set(frame);
        }

        return {
            frame: wireFrame,
            plainFrame: frame,
            rawSize: rawBytes.length,
            gzip,
            cipher,
            passphrase,
            whiten: Boolean(whiten),
            whitenSeed: resolvedWhitenSeed,
            crcHex: `0x${crcVal.toString(16).toUpperCase().padStart(8, '0')}`
        };
    }

    // ── 比特流读取器（透明支持 Hamming(7,4) FEC + 原始比特流）──
    function createChannelBitReader(frameBytes, { fec = false } = {}) {
        const totalBits = fec ? frameBytes.length * 14 : frameBytes.length * 8;
        let bitPos = 0;

        function getBitAt(pos) {
            if (pos >= totalBits) return 0;
            if (!fec) {
                return (frameBytes[pos >>> 3] >>> (7 - (pos & 7))) & 1;
            }
            const nibbleIdx = Math.floor(pos / 7);
            const bitInCode = pos % 7;
            const byteVal = frameBytes[nibbleIdx >>> 1];
            const nibble = (nibbleIdx & 1) === 0 ? ((byteVal >>> 4) & 0xF) : (byteVal & 0xF);
            const code7 = encodeHamming74(nibble);
            return (code7 >>> (6 - bitInCode)) & 1;
        }

        function readBits(count) {
            let value = 0;
            for (let i = 0; i < count; i++) {
                value = (value << 1) | getBitAt(bitPos++);
            }
            return value;
        }

        return {
            totalBits,
            get bitPos() { return bitPos; },
            get done() { return bitPos >= totalBits; },
            readBits
        };
    }

    // ── 费茨定律（最小加加速度 Minimum-Jerk）拟人运动学 + 跳点隐写编码器 ──
    function createPointEncoder(frameBytes, modeId, { fec = false, skipStego = false, prngSeed = 0 } = {}) {
        const cfg = MODES[modeId] || MODES.lsb4;
        const reader = createChannelBitReader(frameBytes, { fec });
        const totalCarrierPoints = Math.ceil(reader.totalBits / cfg.bitsPerPoint);
        const estimatedTotalPoints = skipStego ? Math.ceil(totalCarrierPoints / (SKIP_CARRIER_THRESHOLD / 100)) : totalCarrierPoints;
        const axisMask = ~((1 << cfg.bitsPerAxis) - 1);
        const skipPrng = skipStego ? createSplitMix32(prngSeed || 0x736b6970) : null;

        // 费茨定律变速贝塞尔状态
        let segLen = 36 + Math.floor(Math.random() * 24);
        let stepInSeg = 0;
        const margin = 86;
        const randCoord = () => margin + Math.random() * (1024 - margin * 2);
        let p0 = { x: 200 + Math.random() * 624, y: 200 + Math.random() * 624 };
        let p3 = { x: randCoord(), y: randCoord() };
        let p1 = { x: randCoord(), y: randCoord() };
        let p2 = { x: randCoord(), y: randCoord() };
        let pointIdx = 0;
        let carrierCount = 0;
        let decoyCount = 0;

        function nextAutoBasePoint() {
            if (stepInSeg >= segLen) {
                p0 = p3;
                p3 = { x: randCoord(), y: randCoord() };
                // 拟人过冲回拉：控制点略微超出目标再回落
                const dx = p3.x - p0.x;
                const dy = p3.y - p0.y;
                p1 = {
                    x: Math.max(36, Math.min(988, p0.x + dx * 0.32 + (Math.random() - 0.5) * 280)),
                    y: Math.max(36, Math.min(988, p0.y + dy * 0.32 + (Math.random() - 0.5) * 280))
                };
                p2 = {
                    x: Math.max(36, Math.min(988, p3.x + dx * 0.08 + (Math.random() - 0.5) * 220)),
                    y: Math.max(36, Math.min(988, p3.y + dy * 0.08 + (Math.random() - 0.5) * 220))
                };
                segLen = 34 + Math.floor(Math.random() * 28);
                stepInSeg = 0;
            }
            const rawT = stepInSeg / segLen;
            stepInSeg++;
            // Minimum-Jerk 费茨定律变速曲线：起步平滑加速，中段自然巡航，末端减速收敛
            const t = rawT * rawT * rawT * (10 + rawT * (-15 + 6 * rawT));
            const u = 1 - t;
            // 轻微生理手抖（±0.7px）
            const tremorX = (Math.random() - 0.5) * 1.4;
            const tremorY = (Math.random() - 0.5) * 1.4;
            const origX = Math.max(0, Math.min(1023, Math.round(
                u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x + tremorX
            )));
            const origY = Math.max(0, Math.min(1023, Math.round(
                u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y + tremorY
            )));
            return { origX, origY };
        }

        // 将单点（来自真实手滑或自动运动学）编码为下一个信道点
        function encodeSinglePoint(baseX, baseY, { tamper = false } = {}) {
            const seq = pointIdx++;
            const origX = Math.max(0, Math.min(1023, Math.round(baseX)));
            const origY = Math.max(0, Math.min(1023, Math.round(baseY)));
            const isDecoy = skipPrng ? (skipPrng() % 100) >= SKIP_CARRIER_THRESHOLD : false;

            let x = origX;
            let y = origY;
            let bits = '';
            if (isDecoy) {
                decoyCount++;
                bits = '·DECOY';
            } else {
                carrierCount++;
                const xBitsVal = reader.readBits(cfg.bitsPerAxis);
                const yBitsVal = reader.readBits(cfg.bitsPerAxis);
                if (!cfg.isLSB) {
                    x = xBitsVal;
                    y = yBitsVal;
                } else {
                    x = (origX & axisMask) | xBitsVal;
                    y = (origY & axisMask) | yBitsVal;
                }
                bits = xBitsVal.toString(2).padStart(cfg.bitsPerAxis, '0')
                    + yBitsVal.toString(2).padStart(cfg.bitsPerAxis, '0');
            }

            let tampered = false;
            if (tamper && !isDecoy) {
                x = (x ^ 1) & 1023;
                tampered = true;
            }
            return { seq, x, y, origX, origY, bits, isDecoy, tampered };
        }

        function nextBatch(maxPoints, { sampleLimit = 36, tamperOne = false } = {}) {
            const coords = [];
            const samples = [];
            let count = 0;
            let tamperInjected = false;
            const targetTamperOffset = tamperOne ? Math.max(0, Math.floor(Math.min(maxPoints, Math.max(1, totalCarrierPoints - carrierCount)) / 2)) : -1;
            const stride = Math.max(1, Math.floor(maxPoints / Math.max(1, sampleLimit)));

            while (count < maxPoints && !reader.done) {
                const base = cfg.isLSB ? nextAutoBasePoint() : { origX: 0, origY: 0 };
                const shouldTamper = tamperOne && !tamperInjected && count >= targetTamperOffset;
                const pt = encodeSinglePoint(base.origX, base.origY, { tamper: shouldTamper });
                if (pt.tampered) tamperInjected = true;
                coords.push(pt.x, pt.y);
                if (pt.tampered || count % stride === 0 || reader.done || count === maxPoints - 1) {
                    samples.push(pt);
                }
                count++;
            }

            return {
                coords,
                samples,
                count,
                sentPoints: pointIdx,
                carrierCount,
                decoyCount,
                totalCarrierPoints,
                totalPoints: Math.max(pointIdx, estimatedTotalPoints),
                progressRatio: Math.min(1, carrierCount / Math.max(1, totalCarrierPoints)),
                done: reader.done
            };
        }

        return {
            cfg,
            totalBits: reader.totalBits,
            totalCarrierPoints,
            totalPoints: estimatedTotalPoints,
            get sentPoints() { return pointIdx; },
            get carrierCount() { return carrierCount; },
            get decoyCount() { return decoyCount; },
            get done() { return reader.done; },
            get progressRatio() { return Math.min(1, carrierCount / Math.max(1, totalCarrierPoints)); },
            encodeSinglePoint,
            nextBatch
        };
    }

    // ── 实时 WAF / 异常行为统计检测器（攻防双视角）──
    function createAnomalyDetector() {
        let prev = null;
        let prevAngle = null;
        let totalSteps = 0;
        let jumpSteps = 0;
        let stepDistSum = 0;
        let stepDistSqSum = 0;
        let sharpTurns = 0;
        let angleCount = 0;
        let lsb0 = 0;
        let lsb1 = 0;
        let lsbPairs = [0, 0, 0, 0];

        function feed(x, y) {
            if (prev) {
                const dx = x - prev.x;
                const dy = y - prev.y;
                const dist = Math.hypot(dx, dy);
                totalSteps++;
                stepDistSum += dist;
                stepDistSqSum += dist * dist;
                if (dist > 95) jumpSteps++;
                if (dist > 1) {
                    const ang = Math.atan2(dy, dx);
                    if (prevAngle !== null) {
                        let diff = Math.abs(ang - prevAngle);
                        if (diff > Math.PI) diff = 2 * Math.PI - diff;
                        angleCount++;
                        if (diff > Math.PI * 0.65) sharpTurns++;
                    }
                    prevAngle = ang;
                }
            }
            prev = { x, y };
            if ((x & 1) === 0) lsb0++; else lsb1++;
            if ((y & 1) === 0) lsb0++; else lsb1++;
            lsbPairs[x & 3]++;
            lsbPairs[y & 3]++;
        }

        function summary({ skipStego = false, whiten = false } = {}) {
            if (totalSteps < 3) return { score: 6, level: 'low', label: tx('极隐蔽', 'Stealth'), jumpPct: 0, chiSq: 0 };
            const jumpRatio = jumpSteps / totalSteps;
            const meanDist = stepDistSum / totalSteps;
            const variance = Math.max(0, stepDistSqSum / totalSteps - meanDist * meanDist);
            const sharpRatio = angleCount > 0 ? sharpTurns / angleCount : 0;

            const lsbTotal = Math.max(1, lsb0 + lsb1);
            const expected2 = lsbTotal / 2;
            const chi2 = ((lsb0 - expected2) ** 2 + (lsb1 - expected2) ** 2) / expected2;
            const pairTotal = Math.max(1, lsbPairs.reduce((a, b) => a + b, 0));
            const exp4 = pairTotal / 4;
            const chi4 = lsbPairs.reduce((s, c) => s + ((c - exp4) ** 2) / exp4, 0);

            // 综合风险评分 0..100（低=极难察觉，高=极易被风控抓出）
            let score = 0;
            score += Math.min(62, jumpRatio * 120);
            score += Math.min(24, sharpRatio * 42);
            score += Math.min(18, Math.sqrt(variance) * 0.14);
            score += Math.min(16, (chi2 + chi4 * 0.5) * 1.4);
            if (skipStego && jumpRatio < 0.05) score *= 0.72;
            if (whiten && jumpRatio < 0.05) score *= 0.85;
            score = Math.max(3, Math.min(99, Math.round(score)));

            const level = score >= 60 ? 'high' : score >= 28 ? 'mid' : 'low';
            const label = level === 'high' ? tx('易暴露', 'High Risk')
                : level === 'mid' ? tx('中等', 'Medium')
                : tx('极隐蔽', 'Stealth');
            return {
                score,
                level,
                label,
                jumpPct: Math.round(jumpRatio * 100),
                meanDist: Number(meanDist.toFixed(1)),
                chiSq: Number((chi2 + chi4 * 0.5).toFixed(2))
            };
        }

        return { feed, summary };
    }

    // ── 客户端离线解码器（供实验室离线验证导出日志使用）──
    async function decodeOfflineLog(logData) {
        const modeCfg = MODES[logData?.mode] || MODES.lsb4;
        const axisMask = (1 << modeCfg.bitsPerAxis) - 1;
        const fec = Boolean(logData?.fec);
        const whiten = Boolean(logData?.whiten);
        const skipStego = Boolean(logData?.skipStego);
        const whitenPrng = whiten ? createSplitMix32((Number(logData.whitenSeed) || 0) >>> 0) : null;
        const skipPrng = skipStego ? createSplitMix32((Number(logData.prngSeed) || 0) >>> 0) : null;

        let bitAcc = 0;
        let bitCount = 0;
        let fecNibbleHigh = -1;
        let fecCorrectedBits = 0;
        let carrierPoints = 0;
        let decoyPoints = 0;
        const bytes = [];
        let header = null;

        const pushByte = rawByte => {
            if (header && bytes.length >= header.totalFrameBytes) return;
            const b = whitenPrng ? ((rawByte ^ (whitenPrng() & 0xFF)) & 0xFF) : (rawByte & 0xFF);
            bytes.push(b);
            if (!header && bytes.length === HEADER_SIZE) {
                if (bytes[0] !== FRAME_MAGIC_0 || bytes[1] !== FRAME_MAGIC_1) {
                    throw new Error('帧头 MAGIC 校验失败（可能密钥/白化种子或模式不匹配）');
                }
                const flags = bytes[2];
                const dv = new DataView(new Uint8Array(bytes).buffer);
                const metaLen = dv.getUint16(3, false);
                const payloadLen = dv.getUint32(5, false);
                header = {
                    flags,
                    isEncryptedAes: (flags & FLAG_ENCRYPTED_AES) !== 0,
                    isGzip: (flags & FLAG_GZIP) !== 0,
                    isEncryptedFnv: (flags & FLAG_ENCRYPTED_FNV) !== 0,
                    isEcdhKey: (flags & FLAG_ECDH_KEY) !== 0,
                    metaLen,
                    payloadLen,
                    totalFrameBytes: HEADER_SIZE + metaLen + payloadLen + CRC_SIZE
                };
            }
        };

        const feedBits = (val, width) => {
            bitAcc = (bitAcc << width) | val;
            bitCount += width;
            if (fec) {
                while (bitCount >= 7) {
                    bitCount -= 7;
                    const code7 = (bitAcc >>> bitCount) & 0x7F;
                    bitAcc &= (1 << bitCount) - 1;
                    if (header && bytes.length >= header.totalFrameBytes) continue;
                    const dec = decodeHamming74(code7);
                    if (dec.corrected) fecCorrectedBits++;
                    if (fecNibbleHigh < 0) fecNibbleHigh = dec.nibble;
                    else { pushByte((fecNibbleHigh << 4) | dec.nibble); fecNibbleHigh = -1; }
                }
            } else {
                while (bitCount >= 8) {
                    bitCount -= 8;
                    const byteVal = (bitAcc >>> bitCount) & 0xFF;
                    bitAcc &= (1 << bitCount) - 1;
                    pushByte(byteVal);
                }
            }
        };

        const pts = Array.isArray(logData?.points) ? logData.points : [];
        for (const pt of pts) {
            const x = Array.isArray(pt) ? Number(pt[0]) : Number(pt.x);
            const y = Array.isArray(pt) ? Number(pt[1]) : Number(pt.y);
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            if (header && bytes.length >= header.totalFrameBytes) break;
            if (skipPrng && (skipPrng() % 100) >= SKIP_CARRIER_THRESHOLD) {
                decoyPoints++;
                continue;
            }
            carrierPoints++;
            feedBits(Math.round(x) & axisMask, modeCfg.bitsPerAxis);
            feedBits(Math.round(y) & axisMask, modeCfg.bitsPerAxis);
        }

        if (!header || bytes.length < header.totalFrameBytes) {
            throw new Error(`坐标点数不足，未能收齐完整帧（已解 ${bytes.length} B）`);
        }

        const fullFrame = new Uint8Array(bytes.slice(0, header.totalFrameBytes));
        const bodyLen = header.totalFrameBytes - CRC_SIZE;
        const dv = new DataView(fullFrame.buffer);
        const expectedCrc = dv.getUint32(bodyLen, false);
        const actualCrc = crc32(fullFrame.subarray(0, bodyLen));
        if (expectedCrc !== actualCrc) {
            throw new Error(`CRC32 校验失败（期望 0x${expectedCrc.toString(16).toUpperCase()}，实际 0x${actualCrc.toString(16).toUpperCase()}）`);
        }

        const meta = JSON.parse(textDecoder.decode(fullFrame.subarray(HEADER_SIZE, HEADER_SIZE + header.metaLen)));
        let payload = fullFrame.subarray(HEADER_SIZE + header.metaLen, bodyLen);

        if (header.isEncryptedAes) {
            if (!hasSubtleCrypto) throw new Error('当前环境缺少 Web Crypto，无法在本地解密 AES-256-GCM');
            if (header.isEcdhKey && logData.aesKeyHex) {
                const key = await crypto.subtle.importKey('raw', hexToBytes(logData.aesKeyHex), { name: 'AES-GCM' }, false, ['decrypt']);
                const iv = payload.subarray(0, 12);
                const cipher = payload.subarray(12);
                payload = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher));
            } else {
                const salt = payload.subarray(0, 16);
                const iv = payload.subarray(16, 28);
                const cipher = payload.subarray(28);
                const baseKey = await crypto.subtle.importKey('raw', textEncoder.encode(logData.passphrase || ''), 'PBKDF2', false, ['deriveKey']);
                const aesKey = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' }, baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
                payload = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipher));
            }
        } else if (header.isEncryptedFnv) {
            const expectedTag = fnvHashBytes(`${logData.passphrase || ''}:tag`, 4);
            for (let i = 0; i < 4; i++) if (payload[i] !== expectedTag[i]) throw new Error('FNV-XOR 口令校验失败');
            const cipher = payload.subarray(4);
            const stream = fnvHashBytes(logData.passphrase || '', cipher.length);
            const out = new Uint8Array(cipher.length);
            for (let i = 0; i < cipher.length; i++) out[i] = cipher[i] ^ stream[i];
            payload = out;
        }

        let plain = payload;
        if (header.isGzip && typeof DecompressionStream === 'function') {
            const ds = new Response(new Blob([payload]).stream().pipeThrough(new DecompressionStream('gzip')));
            plain = new Uint8Array(await ds.arrayBuffer());
        }

        return {
            name: meta.name || 'decoded.bin',
            mime: meta.mime || 'application/octet-stream',
            bytes: plain,
            crc32: `0x${actualCrc.toString(16).toUpperCase().padStart(8, '0')}`,
            fecCorrectedBits,
            carrierPoints,
            decoyPoints,
            totalPoints: pts.length
        };
    }

    // ── 右下角悬浮窗 HUD ──
    const hud = {
        el: null,
        els: {},
        ctx: null,
        magCtx: null,
        trail: [],
        currentPoint: null,
        modeId: 'lsb4',
        running: false,
        activeTab: 'canvas',
        handMode: false,
        tamperNext: false,
        cancelCb: null,
        retryCb: null,
        autoTakeoverCb: null,
        lastExportLog: null,
        wireLogs: [],
        autoHideTimer: 0,
        hovering: false,
        drag: null
    };

    function ensureHud() {
        if (hud.el) return hud.el;
        const root = document.createElement('section');
        root.id = 'dcTrajectoryHud';
        root.className = 'dc-traj-hud';
        root.setAttribute('role', 'status');
        root.setAttribute('aria-live', 'polite');
        root.innerHTML = `
            <div class="dc-traj-hud-head" data-traj-drag>
                <span class="dc-traj-status-dot" data-traj="dot"></span>
                <span class="dc-traj-hud-title">${esc(tx('轨迹隐蔽信道', 'Trajectory Channel'))}</span>
                <span class="dc-traj-hud-tag" data-traj="cipher">ECDH+AES</span>
                <span class="dc-traj-hud-tag is-mode" data-traj="mode">LSB 4b</span>
                <div class="dc-traj-hud-btns">
                    <button type="button" class="dc-traj-hud-iconbtn" data-traj-act="lab" title="${esc(tx('打开轨迹信道实验室', 'Open Trajectory Lab'))}">🧪</button>
                    <button type="button" class="dc-traj-hud-iconbtn" data-traj-act="min" title="${esc(tx('收起/展开', 'Minimize'))}">—</button>
                    <button type="button" class="dc-traj-hud-iconbtn" data-traj-act="close" title="${esc(tx('关闭', 'Close'))}">×</button>
                </div>
            </div>
            <div class="dc-traj-hud-body">
                <div class="dc-traj-file-row">
                    <span class="dc-traj-file-name" data-traj="file">-</span>
                    <span class="dc-traj-file-state" data-traj="state">${esc(tx('准备中…', 'Preparing…'))}</span>
                </div>
                <div class="dc-traj-subtabs">
                    <div class="dc-traj-tab-group">
                        <button type="button" class="dc-traj-tab is-active" data-traj-tab="canvas">${esc(tx('轨迹画布', 'Canvas'))}</button>
                        <button type="button" class="dc-traj-tab" data-traj-tab="wire">${esc(tx('Wire 抓包', 'Wire JSON'))}</button>
                    </div>
                    <div class="dc-traj-risk-pill is-low" data-traj="riskPill" title="${esc(tx('实时风控异常度评估（跳变方差 / 转向角 / LSB 卡方）', 'Live anomaly score'))}">
                        <span>${esc(tx('隐蔽', 'Stealth'))}</span>
                        <b data-traj="riskVal">6%</b>
                    </div>
                </div>
                <div class="dc-traj-stage" data-traj="stagePane">
                    <canvas class="dc-traj-canvas" data-traj="canvas"></canvas>
                    <span class="dc-traj-stage-pill" data-traj="space">1024×1024 · TX → SERVER</span>
                    <div class="dc-traj-hand-banner" data-traj="handBanner" hidden>
                        <span>✋ ${esc(tx('在画布或页面上晃动鼠标，把数据寄生进你的真实轨迹', 'Move mouse over canvas or page to embed bits'))}</span>
                    </div>
                    <div class="dc-traj-mag" data-traj="magBox">
                        <div class="dc-traj-mag-bar"><span>LSB</span><span data-traj="delta">Δ(0,0)</span></div>
                        <canvas class="dc-traj-mag-canvas" data-traj="magCanvas"></canvas>
                    </div>
                </div>
                <div class="dc-traj-wire" data-traj="wirePane" hidden>
                    <div class="dc-traj-wire-head">
                        <span>${esc(tx('真实 POST /api/ai/uploads/trajectory 报文', 'Actual HTTP payload (coords only)'))}</span>
                        <span data-traj="wireMeta">0 req</span>
                    </div>
                    <div class="dc-traj-wire-log" data-traj="wireLog"></div>
                </div>
                <div class="dc-traj-telemetry">
                    <div class="dc-traj-tel-row"><span class="dc-traj-tel-k">(x,y)</span><span class="dc-traj-tel-v is-cyan" data-traj="coord">(---, ---)</span></div>
                    <div class="dc-traj-tel-row"><span class="dc-traj-tel-k">Bits</span><span class="dc-traj-tel-v is-emerald" data-traj="bits">----</span></div>
                    <div class="dc-traj-tel-row"><span class="dc-traj-tel-k">X 10b</span><span class="dc-traj-tel-v" data-traj="xbin">----------</span></div>
                    <div class="dc-traj-tel-row"><span class="dc-traj-tel-k">Y 10b</span><span class="dc-traj-tel-v" data-traj="ybin">----------</span></div>
                    <div class="dc-traj-tel-row"><span class="dc-traj-tel-k">FEC</span><span class="dc-traj-tel-v" data-traj="fecStat">${esc(tx('待命', 'Ready'))}</span></div>
                    <div class="dc-traj-tel-row"><span class="dc-traj-tel-k">CRC32</span><span class="dc-traj-tel-v" data-traj="crc">${esc(tx('待校验', 'Pending'))}</span></div>
                </div>
                <div class="dc-traj-progress-wrap">
                    <div class="dc-traj-progress-meta">
                        <span data-traj="pts">0 / 0 点</span>
                        <span data-traj="speed">0 B/s · 0%</span>
                    </div>
                    <div class="dc-traj-progress-track"><div class="dc-traj-progress-fill" data-traj="bar"></div></div>
                </div>
                <div class="dc-traj-foot">
                    <span class="dc-traj-note" data-traj="note">${esc(tx('真实坐标编码传输中…', 'Streaming real coordinates…'))}</span>
                    <div class="dc-traj-foot-actions">
                        <button type="button" class="dc-traj-mini-btn" data-traj-act="hand" title="${esc(tx('切换真实手滑寄生 / 自动拟人轨迹', 'Switch hand-draw / auto driver'))}">${esc(tx('手滑', 'Hand'))}</button>
                        <button type="button" class="dc-traj-mini-btn" data-traj-act="speed" title="${esc(tx('切换演示动画/极速模式', 'Toggle visual/turbo speed'))}">Turbo</button>
                        <button type="button" class="dc-traj-mini-btn is-warn" data-traj-act="tamper" title="${esc(tx('将下一批坐标偏移 1 像素：关 FEC 触发拦截，开 FEC 触发自动自愈', 'Flip 1px: tests CRC32 block or FEC self-heal'))}">⚡ 1px</button>
                        <button type="button" class="dc-traj-mini-btn is-primary" data-traj-act="export" hidden title="${esc(tx('导出本次纯坐标日志 JSON（可拖入实验室离线解码验证）', 'Export pure coordinate JSON log'))}">⬇ JSON</button>
                        <button type="button" class="dc-traj-mini-btn is-primary" data-traj-act="retry" hidden>${esc(tx('重传', 'Retry'))}</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(root);
        hud.el = root;
        hud.els = {};
        root.querySelectorAll('[data-traj]').forEach(node => { hud.els[node.dataset.traj] = node; });
        hud.ctx = hud.els.canvas.getContext('2d');
        hud.magCtx = hud.els.magCanvas.getContext('2d');

        root.addEventListener('mouseenter', () => { hud.hovering = true; clearTimeout(hud.autoHideTimer); });
        root.addEventListener('mouseleave', () => { hud.hovering = false; });

        root.addEventListener('click', event => {
            const tab = event.target.closest('[data-traj-tab]');
            if (tab) {
                setHudTab(tab.dataset.trajTab);
                return;
            }
            const btn = event.target.closest('[data-traj-act]');
            if (!btn) return;
            const act = btn.dataset.trajAct;
            if (act === 'lab') {
                window.DragonTrajectoryLab?.open?.();
            } else if (act === 'min') {
                root.classList.toggle('is-minimized');
                btn.textContent = root.classList.contains('is-minimized') ? '▢' : '—';
                if (!root.classList.contains('is-minimized')) resizeHudCanvases();
            } else if (act === 'close') {
                if (hud.running && typeof hud.cancelCb === 'function') hud.cancelCb();
                hideHud();
            } else if (act === 'hand') {
                if (hud.running && hud.handMode && typeof hud.autoTakeoverCb === 'function') {
                    hud.autoTakeoverCb();
                } else {
                    const nextDriver = getConfig().driver === 'hand' ? 'auto' : 'hand';
                    setConfig({ driver: nextDriver });
                    syncHudButtons();
                }
            } else if (act === 'speed') {
                const nextSpeed = getConfig().speed === 'turbo' ? 'visual' : 'turbo';
                setConfig({ speed: nextSpeed });
                syncHudButtons();
            } else if (act === 'tamper') {
                if (!hud.running) return;
                hud.tamperNext = true;
                const fecOn = getConfig().fec;
                setHudNote(fecOn
                    ? tx('已注入 1px 篡改，等待 Hamming FEC 实时自愈…', 'Injected 1px tamper · testing FEC self-heal…')
                    : tx('已注入 1px 篡改，等待服务端 CRC32 拦截…', 'Injected 1px tamper · testing server CRC32…'), 'warn');
            } else if (act === 'export') {
                downloadLastExportLog();
            } else if (act === 'retry') {
                if (typeof hud.retryCb === 'function') hud.retryCb();
            }
        });

        // 拖拽悬浮窗
        const head = root.querySelector('[data-traj-drag]');
        head.addEventListener('pointerdown', event => {
            if (event.target.closest('button')) return;
            const rect = root.getBoundingClientRect();
            hud.drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
            root.style.left = `${rect.left}px`;
            root.style.top = `${rect.top}px`;
            root.style.right = 'auto';
            root.style.bottom = 'auto';
            head.setPointerCapture?.(event.pointerId);
        });
        head.addEventListener('pointermove', event => {
            if (!hud.drag) return;
            const x = Math.max(8, Math.min(window.innerWidth - root.offsetWidth - 8, event.clientX - hud.drag.dx));
            const y = Math.max(8, Math.min(window.innerHeight - root.offsetHeight - 8, event.clientY - hud.drag.dy));
            root.style.left = `${Math.round(x)}px`;
            root.style.top = `${Math.round(y)}px`;
        });
        head.addEventListener('pointerup', () => { hud.drag = null; });
        head.addEventListener('pointercancel', () => { hud.drag = null; });

        syncHudButtons();
        resizeHudCanvases();
        return root;
    }

    function setHudTab(tab) {
        hud.activeTab = tab === 'wire' ? 'wire' : 'canvas';
        if (!hud.el) return;
        hud.el.querySelectorAll('[data-traj-tab]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.trajTab === hud.activeTab);
        });
        hud.els.stagePane.hidden = hud.activeTab !== 'canvas';
        hud.els.wirePane.hidden = hud.activeTab !== 'wire';
        if (hud.activeTab === 'canvas') resizeHudCanvases();
        else renderWireLogs();
    }

    function pushWireLog(payload, seq) {
        const previewCoords = payload.coords.slice(0, 10).join(',');
        const suffix = payload.coords.length > 10 ? `, …(${payload.coords.length / 2} pts)` : '';
        const line = `POST #${seq} {"uploadId":"${String(payload.uploadId || '').slice(0, 8)}…","seq":${seq},"coords":[${previewCoords}${suffix}]}`;
        hud.wireLogs.push(line);
        if (hud.wireLogs.length > 40) hud.wireLogs.shift();
        if (hud.els.wireMeta) hud.els.wireMeta.textContent = `${seq + 1} req`;
        if (hud.activeTab === 'wire') renderWireLogs();
    }

    function renderWireLogs() {
        if (!hud.els.wireLog) return;
        hud.els.wireLog.innerHTML = hud.wireLogs.length
            ? hud.wireLogs.map(line => `<div class="dc-traj-wire-line">${esc(line)}</div>`).join('')
            : `<div class="dc-traj-wire-empty">// ${esc(tx('等待坐标批次发送…', 'Waiting for coordinate packets…'))}</div>`;
        hud.els.wireLog.scrollTop = hud.els.wireLog.scrollHeight;
    }

    function downloadLastExportLog() {
        if (!hud.lastExportLog) return;
        const blob = new Blob([JSON.stringify(hud.lastExportLog, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `trajectory-log-${(hud.lastExportLog.fileName || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_')}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function syncHudButtons() {
        if (!hud.el) return;
        const cfg = getConfig();
        const speedBtn = hud.el.querySelector('[data-traj-act="speed"]');
        if (speedBtn) {
            speedBtn.classList.toggle('is-active', cfg.speed === 'turbo');
            speedBtn.textContent = cfg.speed === 'turbo' ? 'Turbo ✓' : 'Turbo';
        }
        const handBtn = hud.el.querySelector('[data-traj-act="hand"]');
        if (handBtn) {
            if (hud.running && hud.handMode) {
                handBtn.classList.add('is-active');
                handBtn.textContent = tx('自动接管', 'Auto finish');
            } else {
                const isHand = cfg.driver === 'hand';
                handBtn.classList.toggle('is-active', isHand);
                handBtn.textContent = isHand ? tx('手滑 ✓', 'Hand ✓') : tx('手滑', 'Hand');
            }
        }
    }

    function showHud() {
        const el = ensureHud();
        clearTimeout(hud.autoHideTimer);
        el.hidden = false;
        el.classList.remove('is-minimized', 'is-error', 'is-success');
        const minBtn = el.querySelector('[data-traj-act="min"]');
        if (minBtn) minBtn.textContent = '—';
        syncHudButtons();
        requestAnimationFrame(() => resizeHudCanvases());
    }

    function hideHud() {
        clearTimeout(hud.autoHideTimer);
        if (hud.el) hud.el.hidden = true;
    }

    function setHudNote(message, tone = '') {
        if (!hud.els.note) return;
        hud.els.note.textContent = message;
        hud.els.note.className = `dc-traj-note${tone ? ` is-${tone}` : ''}`;
    }

    function updateRiskPill(summary) {
        if (!hud.els.riskPill || !hud.els.riskVal) return;
        hud.els.riskPill.className = `dc-traj-risk-pill is-${summary.level}`;
        hud.els.riskPill.querySelector('span').textContent = summary.label;
        hud.els.riskVal.textContent = `${summary.score}%`;
        hud.els.riskPill.title = tx(
            `异常评分 ${summary.score}% · 瞬移率 ${summary.jumpPct}% · 均步长 ${summary.meanDist || 0}px · LSB 卡方 ${summary.chiSq}`,
            `Risk ${summary.score}% · Jumps ${summary.jumpPct}% · Mean step ${summary.meanDist || 0}px · LSB χ² ${summary.chiSq}`
        );
    }

    function resizeHudCanvases() {
        if (!hud.el || hud.el.hidden || hud.el.classList.contains('is-minimized') || hud.activeTab !== 'canvas') return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cRect = hud.els.canvas.getBoundingClientRect();
        if (cRect.width > 0 && cRect.height > 0) {
            hud.els.canvas.width = Math.round(cRect.width * dpr);
            hud.els.canvas.height = Math.round(cRect.height * dpr);
        }
        const mRect = hud.els.magCanvas.getBoundingClientRect();
        if (mRect.width > 0 && mRect.height > 0) {
            hud.els.magCanvas.width = Math.round(mRect.width * dpr);
            hud.els.magCanvas.height = Math.round(mRect.height * dpr);
        }
        drawHudScene();
    }

    function drawHudScene() {
        if (!hud.ctx || !hud.els.canvas) return;
        const w = hud.els.canvas.width;
        const h = hud.els.canvas.height;
        if (!w || !h) return;
        const ctx = hud.ctx;
        const sx = w / 1024;
        const sy = h / 1024;

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = 'rgba(30, 41, 59, 0.85)';
        ctx.lineWidth = 1;
        for (const tick of [256, 512, 768]) {
            ctx.beginPath(); ctx.moveTo(tick * sx, 0); ctx.lineTo(tick * sx, h); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(0, tick * sy); ctx.lineTo(w, tick * sy); ctx.stroke();
        }

        const isLSB = (MODES[hud.modeId] || MODES.lsb4).isLSB;
        const pts = hud.trail;
        if (pts.length > 1) {
            for (let i = 1; i < pts.length; i++) {
                const alpha = Math.pow(i / pts.length, 1.35);
                ctx.beginPath();
                ctx.moveTo(pts[i - 1].x * sx, pts[i - 1].y * sy);
                ctx.lineTo(pts[i].x * sx, pts[i].y * sy);
                if (pts[i].tampered) {
                    ctx.strokeStyle = 'rgba(244, 63, 94, 0.95)';
                    ctx.lineWidth = 2.6;
                } else if (pts[i].isDecoy) {
                    ctx.strokeStyle = `rgba(148, 163, 184, ${0.14 + alpha * 0.45})`;
                    ctx.lineWidth = 1.4;
                } else if (hud.handMode) {
                    ctx.strokeStyle = `rgba(250, 204, 21, ${0.18 + alpha * 0.8})`;
                    ctx.lineWidth = 2.2;
                } else if (isLSB) {
                    ctx.strokeStyle = `rgba(16, 185, 129, ${0.15 + alpha * 0.8})`;
                    ctx.lineWidth = 2.1;
                } else {
                    ctx.strokeStyle = `rgba(34, 211, 238, ${0.1 + alpha * 0.48})`;
                    ctx.lineWidth = 1.1;
                }
                ctx.stroke();
            }
            if (!isLSB) {
                for (let i = Math.max(0, pts.length - 36); i < pts.length; i++) {
                    const alpha = (i - Math.max(0, pts.length - 36)) / 36;
                    ctx.fillStyle = pts[i].tampered ? '#f43f5e' : `rgba(34, 211, 238, ${0.28 + alpha * 0.7})`;
                    ctx.beginPath();
                    ctx.arc(pts[i].x * sx, pts[i].y * sy, 2.3, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }

        if (hud.currentPoint) {
            const px = hud.currentPoint.x * sx;
            const py = hud.currentPoint.y * sy;
            const grad = ctx.createRadialGradient(px, py, 1, px, py, 20);
            grad.addColorStop(0, hud.currentPoint.tampered ? 'rgba(244, 63, 94, 0.65)' : hud.handMode ? 'rgba(250, 204, 21, 0.6)' : 'rgba(16, 185, 129, 0.58)');
            grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(px, py, 20, 0, Math.PI * 2); ctx.fill();

            ctx.save();
            ctx.translate(px, py);
            ctx.fillStyle = '#f8fafc';
            ctx.strokeStyle = hud.currentPoint.tampered ? '#f43f5e' : hud.handMode ? '#f59e0b' : '#06b6d4';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, 14);
            ctx.lineTo(4, 10.5);
            ctx.lineTo(7.5, 16.5);
            ctx.lineTo(9.5, 15.2);
            ctx.lineTo(6, 9.5);
            ctx.lineTo(10.5, 9.5);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }

        drawHudMagnifier();
    }

    function drawHudMagnifier() {
        if (!hud.magCtx || !hud.els.magCanvas) return;
        const mw = hud.els.magCanvas.width;
        const mh = hud.els.magCanvas.height;
        if (!mw || !mh) return;
        const mctx = hud.magCtx;
        mctx.clearRect(0, 0, mw, mh);
        mctx.fillStyle = '#020617';
        mctx.fillRect(0, 0, mw, mh);

        const cx = mw / 2;
        const cy = mh / 2;
        const cell = mw / 10;
        mctx.strokeStyle = 'rgba(51, 65, 85, 0.5)';
        mctx.lineWidth = 1;
        for (let i = -5; i <= 5; i++) {
            mctx.beginPath(); mctx.moveTo(cx + i * cell, 0); mctx.lineTo(cx + i * cell, mh); mctx.stroke();
            mctx.beginPath(); mctx.moveTo(0, cy + i * cell); mctx.lineTo(mw, cy + i * cell); mctx.stroke();
        }

        const p = hud.currentPoint;
        if (!p) return;
        const dx = p.x - p.origX;
        const dy = p.y - p.origY;
        hud.els.delta.textContent = p.isDecoy ? 'DECOY' : `Δ(${dx >= 0 ? '+' : ''}${dx},${dy >= 0 ? '+' : ''}${dy})`;

        const txPos = cx + Math.max(-4, Math.min(4, dx)) * cell;
        const tyPos = cy + Math.max(-4, Math.min(4, dy)) * cell;

        if (dx !== 0 || dy !== 0) {
            mctx.strokeStyle = '#f59e0b';
            mctx.lineWidth = 1.8;
            mctx.beginPath(); mctx.moveTo(cx, cy); mctx.lineTo(txPos, tyPos); mctx.stroke();
        }

        mctx.save();
        mctx.setLineDash([2.5, 2.5]);
        mctx.strokeStyle = '#94a3b8';
        mctx.lineWidth = 1.4;
        mctx.beginPath(); mctx.arc(cx, cy, cell * 0.45, 0, Math.PI * 2); mctx.stroke();
        mctx.restore();

        mctx.fillStyle = p.tampered ? '#f43f5e' : p.isDecoy ? '#94a3b8' : '#10b981';
        mctx.beginPath(); mctx.arc(txPos, tyPos, cell * 0.42, 0, Math.PI * 2); mctx.fill();
    }

    function updateTelemetry(pt, modeId) {
        const cfg = MODES[modeId] || MODES.lsb4;
        const xb = toBin10(pt.x);
        const yb = toBin10(pt.y);
        const keep = 10 - cfg.bitsPerAxis;
        const cls = cfg.isLSB ? 'dc-traj-bit-lsb' : 'dc-traj-bit-direct';
        hud.els.coord.textContent = `(${pt.x}, ${pt.y})${pt.tampered ? ' ⚡' : ''}`;
        hud.els.coord.className = `dc-traj-tel-v ${pt.tampered ? 'is-rose' : 'is-cyan'}`;
        if (pt.isDecoy) {
            hud.els.xbin.textContent = xb;
            hud.els.ybin.textContent = yb;
            hud.els.bits.textContent = 'DECOY';
        } else {
            hud.els.xbin.innerHTML = `${xb.slice(0, keep)}<span class="${cls}">${xb.slice(keep)}</span>`;
            hud.els.ybin.innerHTML = `${yb.slice(0, keep)}<span class="${cls}">${yb.slice(keep)}</span>`;
            hud.els.bits.textContent = pt.bits.length > 10 ? `${pt.bits.slice(0, 10)}…` : pt.bits;
        }
    }

    function animateSamples(samples, durationMs, modeId, isCancelled) {
        if (!samples.length) return Promise.resolve();
        if (durationMs <= 16 || samples.length === 1) {
            for (const pt of samples) {
                hud.trail.push(pt);
                if (hud.trail.length > 130) hud.trail.shift();
                hud.currentPoint = pt;
            }
            updateTelemetry(samples[samples.length - 1], modeId);
            drawHudScene();
            return Promise.resolve();
        }
        return new Promise(resolve => {
            const start = performance.now();
            let cursor = 0;
            const step = now => {
                if (isCancelled()) return resolve();
                const ratio = Math.min(1, (now - start) / durationMs);
                const target = Math.max(1, Math.ceil(ratio * samples.length));
                while (cursor < target && cursor < samples.length) {
                    const pt = samples[cursor++];
                    hud.trail.push(pt);
                    if (hud.trail.length > 130) hud.trail.shift();
                    hud.currentPoint = pt;
                }
                if (hud.currentPoint) updateTelemetry(hud.currentPoint, modeId);
                drawHudScene();
                if (ratio < 1 && cursor < samples.length) requestAnimationFrame(step);
                else resolve();
            };
            requestAnimationFrame(step);
        });
    }

    async function postTrajectoryBatch(payload, headers, signal, attempt = 0) {
        try {
            const res = await fetch('/api/ai/uploads/trajectory', {
                method: 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const err = new Error(data.error || `HTTP ${res.status}`);
                err.code = data.code || '';
                err.status = res.status;
                err.expectedCrc = data.expectedCrc;
                err.actualCrc = data.actualCrc;
                err.missingSeq = data.missingSeq;
                err.fecCorrectedBits = data.fecCorrectedBits;
                err.fatal = Boolean(data.code) && [400, 403, 404, 413].includes(res.status);
                throw err;
            }
            return data;
        } catch (error) {
            if (error?.name === 'AbortError' || error?.fatal || error?.code === 'TRAJECTORY_SEQ_GAP' || attempt >= 2) throw error;
            await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
            return postTrajectoryBatch(payload, headers, signal, attempt + 1);
        }
    }

    // 真实手滑寄生收集器：监听用户鼠标/触控指针移动，每凑满一批或超时即释放一批真实坐标给发送循环
    function waitForHandBatch(encoder, { maxPoints, isCancelled, onLivePoint, onTakeover }) {
        return new Promise(resolve => {
            const coords = [];
            const samples = [];
            let flushTimer = 0;
            let settled = false;

            const finish = (takeover = false) => {
                if (settled) return;
                settled = true;
                clearTimeout(flushTimer);
                document.removeEventListener('pointermove', onMove, true);
                if (takeover) onTakeover?.();
                resolve({ coords, samples, takeover });
            };

            hud.autoTakeoverCb = () => finish(true);

            const onMove = event => {
                if (settled || isCancelled()) { finish(false); return; }
                const canvasRect = hud.els.canvas?.getBoundingClientRect?.();
                let nx, ny;
                if (canvasRect && canvasRect.width > 10 &&
                    event.clientX >= canvasRect.left && event.clientX <= canvasRect.right &&
                    event.clientY >= canvasRect.top && event.clientY <= canvasRect.bottom) {
                    nx = ((event.clientX - canvasRect.left) / canvasRect.width) * 1023;
                    ny = ((event.clientY - canvasRect.top) / canvasRect.height) * 1023;
                } else {
                    nx = (event.clientX / Math.max(1, window.innerWidth)) * 1023;
                    ny = (event.clientY / Math.max(1, window.innerHeight)) * 1023;
                }
                const injectTamper = hud.tamperNext;
                const pt = encoder.encodeSinglePoint(nx, ny, { tamper: injectTamper });
                if (pt.tampered) hud.tamperNext = false;
                coords.push(pt.x, pt.y);
                samples.push(pt);
                onLivePoint?.(pt);

                if (encoder.done || coords.length >= maxPoints * 2) {
                    finish(false);
                } else if (!flushTimer) {
                    flushTimer = setTimeout(() => finish(false), 260);
                }
            };

            document.addEventListener('pointermove', onMove, true);
        });
    }

    let uploadQueue = Promise.resolve();
    function enqueueUpload(task) {
        const next = uploadQueue.then(task, task);
        uploadQueue = next.catch(() => {});
        return next;
    }

    async function runTrajectoryUpload(file, { uploadFields = {}, authHeaders = {}, onProgress, onRetry, queueIndex = 1, queueTotal = 1, overrideConfig = null } = {}) {
        const cfg = { ...getConfig(), ...(overrideConfig || {}) };
        let effectiveMode = cfg.mode;
        let autoPromoted = false;
        const useHand = cfg.driver === 'hand';

        showHud();
        hud.running = true;
        hud.handMode = useHand;
        hud.tamperNext = false;
        hud.trail = [];
        hud.currentPoint = null;
        hud.retryCb = null;
        hud.autoTakeoverCb = null;
        hud.wireLogs = [];
        hud.lastExportLog = null;
        renderWireLogs();
        syncHudButtons();

        const retryBtn = hud.el.querySelector('[data-traj-act="retry"]');
        const tamperBtn = hud.el.querySelector('[data-traj-act="tamper"]');
        const exportBtn = hud.el.querySelector('[data-traj-act="export"]');
        if (retryBtn) retryBtn.hidden = true;
        if (exportBtn) exportBtn.hidden = true;
        if (tamperBtn) tamperBtn.hidden = false;
        hud.els.handBanner.hidden = !useHand;

        const queueSuffix = queueTotal > 1 ? ` (${queueIndex}/${queueTotal})` : '';
        hud.els.file.textContent = `${file.name}${queueSuffix} · ${formatBytes(file.size)}`;
        hud.els.state.textContent = cfg.encrypt && hasSubtleCrypto ? tx('ECDH 握手…', 'ECDH handshake…') : tx('封帧中…', 'Framing…');
        hud.els.state.className = 'dc-traj-file-state';
        hud.els.dot.className = 'dc-traj-status-dot is-running';
        hud.els.crc.textContent = tx('待校验', 'Pending');
        hud.els.crc.className = 'dc-traj-tel-v';
        hud.els.fecStat.textContent = cfg.fec ? tx('Hamming 开', 'FEC ON') : tx('已关闭', 'OFF');
        hud.els.fecStat.className = `dc-traj-tel-v ${cfg.fec ? 'is-emerald' : ''}`;
        hud.els.bar.style.width = '0%';
        hud.els.speed.textContent = '0 B/s · 0%';
        setHudNote(tx('正在执行 ECDH-P256 握手与全帧封装…', 'Performing ECDH-P256 handshake & framing…'));

        // 先根据原始文件粗估是否需要切 direct 模式，以便 handshake 与最终模式一致
        const rawEstimate = file.size || 0;
        if (!useHand && effectiveMode === 'lsb2' && rawEstimate > LSB2_MAX_FRAME_BYTES * 2) {
            effectiveMode = 'direct';
            autoPromoted = true;
        } else if (!useHand && effectiveMode === 'lsb4' && rawEstimate > LSB4_MAX_FRAME_BYTES * 2) {
            effectiveMode = 'direct';
            autoPromoted = true;
        }

        let ecdhSession = null;
        if (cfg.encrypt && hasSubtleCrypto) {
            ecdhSession = await performEcdhHandshake({
                mode: effectiveMode,
                fec: cfg.fec,
                whiten: cfg.whiten,
                skipStego: cfg.skipStego,
                authHeaders
            });
        }

        const built = await buildTrajectoryFrame(file, {
            encrypt: cfg.encrypt,
            ecdhSession,
            whiten: cfg.whiten,
            whitenSeed: ecdhSession?.whitenSeed || 0
        });

        // 若未走 ECDH 握手且压缩后帧仍过大，自动切高速模式
        if (!ecdhSession && !useHand) {
            if (effectiveMode === 'lsb2' && built.frame.length > LSB2_MAX_FRAME_BYTES) {
                effectiveMode = built.frame.length <= LSB4_MAX_FRAME_BYTES ? 'lsb4' : 'direct';
                autoPromoted = true;
            } else if (effectiveMode === 'lsb4' && built.frame.length > LSB4_MAX_FRAME_BYTES) {
                effectiveMode = 'direct';
                autoPromoted = true;
            }
        }

        hud.modeId = effectiveMode;
        const modeObj = MODES[effectiveMode];
        const prngSeed = ecdhSession?.prngSeed || seedFromBytes(fnvHashBytes(`${built.passphrase || 'dc'}:skip`, 4));
        hud.els.mode.textContent = `${getModePill(effectiveMode)}${cfg.skipStego ? '·跳点' : ''}`;
        hud.els.cipher.textContent = ecdhSession ? 'ECDH+AES' : (built.cipher === 'plain' ? tx('明文', 'Plain') : built.cipher);
        hud.els.magBox.hidden = !modeObj.isLSB;

        const encoder = createPointEncoder(built.frame, effectiveMode, {
            fec: cfg.fec,
            skipStego: cfg.skipStego,
            prngSeed
        });
        const detector = createAnomalyDetector();
        const recordedPoints = [];
        const uploadId = ecdhSession?.uploadId || randomHex(16);
        const controller = new AbortController();
        let cancelled = false;
        hud.cancelCb = () => {
            cancelled = true;
            controller.abort();
            fetch('/api/ai/uploads/trajectory', {
                method: 'POST',
                headers: { ...authHeaders, 'Content-Type': 'application/json' },
                body: JSON.stringify({ uploadId, cancel: true })
            }).catch(() => {});
        };

        const startedAt = performance.now();
        let seq = 0;
        let lastResult = null;
        const sentPayloads = new Map();

        if (ecdhSession) {
            setHudNote(tx(`ECDH-P256 握手完成 (${ecdhSession.serverPubShort}…) · ${cfg.whiten ? '全帧白化' : '明文帧头'}`, `ECDH-P256 ready (${ecdhSession.serverPubShort}…)`));
        } else if (autoPromoted) {
            setHudNote(tx(`文件较大，已自动切换 ${getModePill(effectiveMode)} 高速传输`, `Large file · switched to ${getModePill(effectiveMode)}`), 'warn');
        } else {
            setHudNote(tx(`预计 ~${encoder.totalPoints.toLocaleString()} 点${built.gzip ? ' · 已 gzip' : ''}`, `~${encoder.totalPoints.toLocaleString()} pts${built.gzip ? ' · gzip' : ''}`));
        }

        const recordCoords = (coords, nowMs) => {
            for (let i = 0; i < coords.length; i += 2) {
                const x = coords[i];
                const y = coords[i + 1];
                detector.feed(x, y);
                if (recordedPoints.length < MAX_LOG_POINTS) {
                    recordedPoints.push({ t: Math.round(nowMs - startedAt), x, y });
                }
            }
            updateRiskPill(detector.summary({ skipStego: cfg.skipStego, whiten: cfg.whiten }));
        };

        try {
            while (!encoder.done) {
                if (cancelled) throw Object.assign(new Error(tx('已取消轨迹传输', 'Trajectory upload cancelled')), { cancelled: true });

                let batchCoords = [];
                let batchSamples = [];
                let animMs = 16;

                if (hud.handMode) {
                    hud.els.handBanner.hidden = false;
                    hud.els.state.textContent = tx('等待手滑…', 'Move mouse…');
                    const handBatch = await waitForHandBatch(encoder, {
                        maxPoints: 64,
                        isCancelled: () => cancelled,
                        onLivePoint: pt => {
                            hud.trail.push(pt);
                            if (hud.trail.length > 140) hud.trail.shift();
                            hud.currentPoint = pt;
                            updateTelemetry(pt, effectiveMode);
                            drawHudScene();
                            const pctLive = Math.min(99, encoder.progressRatio * 100);
                            hud.els.bar.style.width = `${pctLive.toFixed(1)}%`;
                            hud.els.pts.textContent = `${encoder.sentPoints.toLocaleString()} ${tx('点', 'pts')} (${tx('载体', 'data')} ${encoder.carrierCount})`;
                            if (typeof onProgress === 'function') onProgress(Math.round(pctLive));
                        },
                        onTakeover: () => {
                            hud.handMode = false;
                            hud.els.handBanner.hidden = true;
                            syncHudButtons();
                            setHudNote(tx('已切换为费茨定律自动轨迹接管剩余数据…', 'Auto-finishing remaining bits…'));
                        }
                    });
                    if (cancelled) throw Object.assign(new Error(tx('已取消轨迹传输', 'Cancelled')), { cancelled: true });
                    batchCoords = handBatch.coords;
                    batchSamples = [];
                    if (!batchCoords.length) continue;
                } else {
                    hud.els.handBanner.hidden = true;
                    const isTurbo = getConfig().speed === 'turbo';
                    const visualBatchSize = Math.max(120, Math.min(MAX_POINTS_PER_BATCH, Math.ceil(encoder.totalPoints / 20)));
                    const batchSize = isTurbo ? MAX_POINTS_PER_BATCH : visualBatchSize;
                    const injectTamper = hud.tamperNext;
                    if (injectTamper) hud.tamperNext = false;

                    const batch = encoder.nextBatch(batchSize, {
                        sampleLimit: isTurbo ? 24 : 34,
                        tamperOne: injectTamper
                    });
                    batchCoords = batch.coords;
                    batchSamples = batch.samples;
                    animMs = isTurbo ? 16 : (encoder.totalPoints <= 4500 ? 110 : 85);
                }

                const payload = seq === 0 && !ecdhSession
                    ? {
                        uploadId,
                        seq,
                        mode: effectiveMode,
                        coords: batchCoords,
                        passphrase: built.passphrase,
                        fec: cfg.fec,
                        whiten: cfg.whiten,
                        whitenSeed: built.whitenSeed,
                        skipStego: cfg.skipStego,
                        prngSeed,
                        ...uploadFields
                    }
                    : { uploadId, seq, coords: batchCoords, ...uploadFields };

                sentPayloads.set(seq, payload);
                if (sentPayloads.size > 16) sentPayloads.delete(seq - 16);
                pushWireLog(payload, seq);
                recordCoords(batchCoords, performance.now());

                const sendWithGapRecovery = async () => {
                    try {
                        return await postTrajectoryBatch(payload, authHeaders, controller.signal);
                    } catch (err) {
                        if (err?.code === 'TRAJECTORY_SEQ_GAP' && Number.isInteger(err.missingSeq) && sentPayloads.has(err.missingSeq)) {
                            let resGap = null;
                            for (let s = err.missingSeq; s <= seq; s++) {
                                const cached = sentPayloads.get(s);
                                if (cached) resGap = await postTrajectoryBatch(cached, authHeaders, controller.signal);
                            }
                            if (resGap) return resGap;
                        }
                        throw err;
                    }
                };

                const [serverRes] = await Promise.all([
                    sendWithGapRecovery(),
                    animateSamples(batchSamples, animMs, effectiveMode, () => cancelled)
                ]);

                lastResult = serverRes;
                seq++;

                const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
                const approxBytes = (encoder.carrierCount * modeObj.bitsPerPoint) / 8;
                const bps = approxBytes / elapsedSec;
                const pct = Math.min(100, encoder.progressRatio * 100);

                hud.els.bar.style.width = `${pct.toFixed(1)}%`;
                hud.els.speed.textContent = `${bps >= 1024 ? `${(bps / 1024).toFixed(1)} KB/s` : `${bps.toFixed(0)} B/s`} · ${Math.round(pct)}%`;
                hud.els.pts.textContent = cfg.skipStego
                    ? `${encoder.sentPoints.toLocaleString()} ${tx('点', 'pts')} (${tx('掩护', 'decoy')} ${encoder.decoyCount})`
                    : `${encoder.sentPoints.toLocaleString()} / ${encoder.totalPoints.toLocaleString()} ${tx('点', 'pts')}`;
                if (serverRes.fecCorrectedBits > 0) {
                    hud.els.fecStat.textContent = tx(`已修复 ${serverRes.fecCorrectedBits}b ✓`, `Healed ${serverRes.fecCorrectedBits}b ✓`);
                    hud.els.fecStat.className = 'dc-traj-tel-v is-emerald';
                }
                if (typeof onProgress === 'function') onProgress(Math.round(pct));

                if (serverRes.done) break;
                hud.els.state.textContent = serverRes.headerParsed
                    ? tx('服务端解码中…', 'Server decoding…')
                    : tx('同步白化帧头…', 'Syncing header…');
            }

            if (!lastResult?.files?.[0]) {
                throw new Error(lastResult?.error || tx('服务端未返回还原后的文件', 'Server did not return restored file'));
            }

            const traj = lastResult.trajectory || {};
            const crcHex = traj.crc32 || built.crcHex;
            const healed = Number(traj.fecCorrectedBits || 0);
            hud.running = false;
            hud.handMode = false;
            hud.cancelCb = null;
            hud.autoTakeoverCb = null;
            hud.els.handBanner.hidden = true;
            if (tamperBtn) tamperBtn.hidden = true;
            syncHudButtons();

            hud.lastExportLog = {
                version: 2,
                exportedAt: new Date().toISOString(),
                fileName: file.name,
                fileSize: file.size,
                mode: effectiveMode,
                fec: cfg.fec,
                whiten: cfg.whiten,
                skipStego: cfg.skipStego,
                cipher: traj.cipher || built.cipher,
                aesKeyHex: ecdhSession?.aesKeyHex || '',
                passphrase: built.passphrase || '',
                whitenSeed: built.whitenSeed,
                prngSeed,
                crc32: crcHex,
                fecCorrectedBits: healed,
                truncated: recordedPoints.length >= MAX_LOG_POINTS,
                points: recordedPoints
            };
            if (exportBtn) exportBtn.hidden = false;

            hud.el.classList.add('is-success');
            hud.els.dot.className = 'dc-traj-status-dot is-success';
            hud.els.state.textContent = healed > 0 ? tx(`自愈还原 ✓`, `Healed ✓`) : tx('还原成功 ✓', 'Restored ✓');
            hud.els.state.className = 'dc-traj-file-state is-success';
            hud.els.crc.textContent = `${crcHex.slice(0, 10)} ✓`;
            hud.els.crc.className = 'dc-traj-tel-v is-emerald';
            hud.els.bar.style.width = '100%';
            if (healed > 0) {
                hud.els.fecStat.textContent = tx(`自愈 ${healed} bit ✓`, `Healed ${healed}b ✓`);
                hud.els.fecStat.className = 'dc-traj-tel-v is-emerald';
                setHudNote(tx(`Hamming FEC 自动修复 ${healed} bit 篡改 · 文件已完整还原`, `FEC healed ${healed} tampered bit(s) · file restored`), 'success');
            } else {
                setHudNote(tx(`已从 ${encoder.sentPoints.toLocaleString()} 点完整还原${cfg.skipStego ? `（含 ${encoder.decoyCount} 掩护点）` : ''}`, `Restored from ${encoder.sentPoints.toLocaleString()} pts`), 'success');
            }

            hud.autoHideTimer = setTimeout(() => {
                if (!hud.running && !hud.hovering) hideHud();
            }, 12000);

            return lastResult;
        } catch (error) {
            hud.running = false;
            hud.handMode = false;
            hud.cancelCb = null;
            hud.autoTakeoverCb = null;
            hud.els.handBanner.hidden = true;
            if (tamperBtn) tamperBtn.hidden = true;
            syncHudButtons();
            if (error?.cancelled || error?.name === 'AbortError') {
                throw Object.assign(new Error(tx('已取消轨迹传输', 'Cancelled')), { cancelled: true });
            }
            hud.el.classList.add('is-error');
            hud.els.dot.className = 'dc-traj-status-dot is-error';
            hud.els.state.textContent = error.code === 'TRAJECTORY_CRC_MISMATCH'
                ? tx('CRC32 拦截 ✕', 'CRC32 Blocked ✕')
                : tx('传输失败 ✕', 'Failed ✕');
            hud.els.state.className = 'dc-traj-file-state is-error';
            if (error.code === 'TRAJECTORY_CRC_MISMATCH') {
                hud.els.crc.textContent = tx('校验失败 ✕', 'Mismatch ✕');
                hud.els.crc.className = 'dc-traj-tel-v is-rose';
            }
            setHudNote(error.message || tx('轨迹传输失败', 'Trajectory upload failed'), 'error');
            if (retryBtn && typeof onRetry === 'function') {
                retryBtn.hidden = false;
                hud.retryCb = () => {
                    retryBtn.hidden = true;
                    onRetry();
                };
            }
            throw error;
        }
    }

    function uploadFile(file, options = {}) {
        return enqueueUpload(() => runTrajectoryUpload(file, options));
    }

    // ── 右键「添加文件」弹出的完整设置菜单 ──
    let ctxMenu = null;
    function closeContextMenu() {
        if (!ctxMenu) return;
        ctxMenu.remove();
        ctxMenu = null;
    }

    function openContextMenu({ x = 0, y = 0, onChange = null } = {}) {
        closeContextMenu();
        const enabled = isEnabled();
        const cfg = getConfig();
        const menu = document.createElement('div');
        menu.id = 'dcTrajectoryContextMenu';
        menu.className = 'dc-traj-ctx';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', tx('轨迹隐蔽传输设置', 'Trajectory transfer settings'));

        const modeRows = Object.values(MODES).map(m => `
            <button type="button" class="dc-traj-ctx-item${cfg.mode === m.id ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${cfg.mode === m.id}" data-traj-mode="${m.id}">
                <span class="dc-traj-ctx-radio" aria-hidden="true"></span>
                <span>${esc(en() ? m.en : m.zh)}</span>
                <span class="dc-traj-ctx-sub">${esc(m.hint)}</span>
            </button>
        `).join('');

        menu.innerHTML = `
            <div class="dc-traj-ctx-head">
                <span>${esc(tx('轨迹隐蔽传输', 'Trajectory Upload'))}</span>
                <span class="dc-traj-ctx-badge">PRO BETA</span>
            </div>
            <button type="button" class="dc-traj-ctx-item" role="menuitemcheckbox" aria-checked="${enabled}" data-traj-toggle="enabled">
                <span>${esc(tx('开启轨迹传输方式', 'Enable trajectory transfer'))}</span>
                <span class="dc-traj-switch" aria-hidden="true"></span>
            </button>
            <div class="dc-traj-ctx-sep" role="separator"></div>
            <div class="dc-traj-ctx-label">${esc(tx('轨迹驱动方式', 'Trajectory driver'))}</div>
            <button type="button" class="dc-traj-ctx-item${cfg.driver === 'auto' ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${cfg.driver === 'auto'}" data-traj-driver="auto">
                <span class="dc-traj-ctx-radio" aria-hidden="true"></span>
                <span>${esc(tx('自动拟人轨迹', 'Auto Fitts kinematics'))}</span>
                <span class="dc-traj-ctx-sub">${esc(tx('费茨定律', 'Fitts'))}</span>
            </button>
            <button type="button" class="dc-traj-ctx-item${cfg.driver === 'hand' ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${cfg.driver === 'hand'}" data-traj-driver="hand">
                <span class="dc-traj-ctx-radio" aria-hidden="true"></span>
                <span>${esc(tx('真实手滑寄生', 'Real mouse hijack'))}</span>
                <span class="dc-traj-ctx-sub">${esc(tx('动鼠标即传', 'Live'))}</span>
            </button>
            <div class="dc-traj-ctx-sep" role="separator"></div>
            <div class="dc-traj-ctx-label">${esc(tx('坐标编码模式', 'Coordinate encoding'))}</div>
            ${modeRows}
            <div class="dc-traj-ctx-sep" role="separator"></div>
            <button type="button" class="dc-traj-ctx-item" role="menuitemcheckbox" aria-checked="${cfg.encrypt}" data-traj-toggle="encrypt">
                <span>${esc(tx('ECDH + AES-256-GCM', 'ECDH + AES-256-GCM'))}</span>
                <span class="dc-traj-switch" aria-hidden="true"></span>
            </button>
            <button type="button" class="dc-traj-ctx-item" role="menuitemcheckbox" aria-checked="${cfg.fec}" data-traj-toggle="fec">
                <span>${esc(tx('Hamming FEC 1px 自愈', 'Hamming FEC self-heal'))}</span>
                <span class="dc-traj-switch" aria-hidden="true"></span>
            </button>
            <button type="button" class="dc-traj-ctx-item" role="menuitemcheckbox" aria-checked="${cfg.whiten}" data-traj-toggle="whiten">
                <span>${esc(tx('全帧白化 (隐藏 ST 头)', 'Full-frame whitening'))}</span>
                <span class="dc-traj-switch" aria-hidden="true"></span>
            </button>
            <button type="button" class="dc-traj-ctx-item" role="menuitemcheckbox" aria-checked="${cfg.skipStego}" data-traj-toggle="skipStego">
                <span>${esc(tx('PRNG 跳点掩护', 'PRNG skip-point decoy'))}</span>
                <span class="dc-traj-switch" aria-hidden="true"></span>
            </button>
            <div class="dc-traj-ctx-sep" role="separator"></div>
            <button type="button" class="dc-traj-ctx-item is-lab-entry" data-traj-open-lab>
                <span>🧪 ${esc(tx('打开轨迹信道实验室', 'Open Trajectory Lab'))}</span>
                <span class="dc-traj-ctx-sub">↗</span>
            </button>
        `;

        menu.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (event.target.closest('[data-traj-open-lab]')) {
                closeContextMenu();
                window.HomeComposer?.close?.();
                window.DragonTrajectoryLab?.open?.();
                return;
            }
            const toggleBtn = event.target.closest('[data-traj-toggle]');
            if (toggleBtn) {
                const key = toggleBtn.dataset.trajToggle;
                if (key === 'enabled') {
                    const next = !isEnabled();
                    setEnabled(next);
                    window.DragonClawText?.toast?.(next
                        ? tx('已开启轨迹传输方式（支持 Shift+拖拽文件直传）', 'Trajectory upload enabled (Shift+drop supported)')
                        : tx('已关闭轨迹传输方式', 'Trajectory upload disabled'));
                    onChange?.({ enabled: next, config: getConfig() });
                    closeContextMenu();
                    return;
                }
                const nextVal = !getConfig()[key];
                setConfig({ [key]: nextVal });
                toggleBtn.setAttribute('aria-checked', String(nextVal));
                onChange?.({ enabled: isEnabled(), config: getConfig() });
                return;
            }
            const driverBtn = event.target.closest('[data-traj-driver]');
            if (driverBtn) {
                const driver = driverBtn.dataset.trajDriver;
                setConfig({ driver });
                if (!isEnabled()) setEnabled(true);
                menu.querySelectorAll('[data-traj-driver]').forEach(btn => {
                    const active = btn.dataset.trajDriver === driver;
                    btn.classList.toggle('is-selected', active);
                    btn.setAttribute('aria-checked', String(active));
                });
                const enableRow = menu.querySelector('[data-traj-toggle="enabled"]');
                if (enableRow) enableRow.setAttribute('aria-checked', 'true');
                onChange?.({ enabled: true, config: getConfig() });
                return;
            }
            const modeBtn = event.target.closest('[data-traj-mode]');
            if (modeBtn) {
                const mode = modeBtn.dataset.trajMode;
                setConfig({ mode });
                if (!isEnabled()) setEnabled(true);
                menu.querySelectorAll('[data-traj-mode]').forEach(btn => {
                    const active = btn.dataset.trajMode === mode;
                    btn.classList.toggle('is-selected', active);
                    btn.setAttribute('aria-checked', String(active));
                });
                const enableRow = menu.querySelector('[data-traj-toggle="enabled"]');
                if (enableRow) enableRow.setAttribute('aria-checked', 'true');
                onChange?.({ enabled: true, config: getConfig() });
            }
        });

        document.body.appendChild(menu);
        ctxMenu = menu;

        const margin = 18;
        const rect = menu.getBoundingClientRect();
        const width = Math.ceil(rect.width);
        const height = Math.ceil(rect.height);
        const maxLeft = Math.max(margin, window.innerWidth - width - margin);
        const maxTop = Math.max(margin, window.innerHeight - height - margin);
        const left = Math.max(margin, Math.min(x, maxLeft));
        const preferredTop = y + height <= window.innerHeight - margin ? y : Math.min(y - height, maxTop);
        const top = Math.max(margin, Math.min(preferredTop, maxTop));
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
    }

    document.addEventListener('pointerdown', event => {
        if (!ctxMenu) return;
        if (event.target.closest('#dcTrajectoryContextMenu')) return;
        closeContextMenu();
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && ctxMenu) {
            event.preventDefault();
            event.stopPropagation();
            closeContextMenu();
        }
    }, true);
    window.addEventListener('resize', () => { closeContextMenu(); resizeHudCanvases(); });

    window.DragonTrajectoryUpload = {
        MODES,
        SKIP_CARRIER_THRESHOLD,
        isEnabled,
        setEnabled,
        getConfig,
        setConfig,
        getModePill,
        openContextMenu,
        closeContextMenu,
        isContextMenuOpen: () => Boolean(ctxMenu),
        uploadFile,
        buildTrajectoryFrame,
        createPointEncoder,
        createAnomalyDetector,
        decodeOfflineLog,
        encodeHamming74,
        decodeHamming74,
        createSplitMix32,
        crc32,
        getLastExportLog: () => hud.lastExportLog,
        downloadLastExportLog,
        hideHud
    };
})();
