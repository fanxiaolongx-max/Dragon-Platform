const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const trajectory = require('../backend/models/chat-upload-trajectory');
const { runWithTenant } = require('../backend/models/tenant-context');

function loadFrontendTrajectory({ withWebCrypto = true } = {}) {
    const store = new Map();
    const win = {
        crypto: withWebCrypto ? crypto.webcrypto : { getRandomValues: arr => crypto.randomFillSync(arr) },
        localStorage: {
            getItem: k => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v))
        },
        dispatchEvent() {},
        addEventListener() {}
    };
    const doc = {
        addEventListener() {},
        createElement() { return { style: {}, setAttribute() {}, querySelectorAll: () => [] }; }
    };
    const code = fs.readFileSync(path.join(__dirname, '../frontend/js/home/trajectory-upload.js'), 'utf8');
    vm.runInNewContext(code, {
        window: win,
        document: doc,
        localStorage: win.localStorage,
        crypto: win.crypto,
        TextEncoder,
        TextDecoder,
        btoa: str => Buffer.from(str, 'binary').toString('base64'),
        atob: str => Buffer.from(str, 'base64').toString('binary'),
        Blob,
        Response,
        CompressionStream: typeof CompressionStream === 'function' ? CompressionStream : undefined,
        DecompressionStream: typeof DecompressionStream === 'function' ? DecompressionStream : undefined,
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        Uint8Array,
        Uint32Array,
        DataView,
        Math,
        JSON,
        Promise,
        setTimeout,
        clearTimeout,
        console
    });
    return win.DragonTrajectoryUpload;
}

function makeFakeFile(name, buffer, type = 'application/octet-stream') {
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    return {
        name,
        type,
        size: bytes.length,
        async arrayBuffer() {
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        }
    };
}

async function performClientServerEcdh({ mode, fec, whiten, skipStego, owner }) {
    const clientKp = await crypto.webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const clientPub = Buffer.from(await crypto.webcrypto.subtle.exportKey('raw', clientKp.publicKey));
    const hs = trajectory.handshake({
        clientPublicKey: clientPub.toString('base64url'),
        mode,
        fec,
        whiten,
        skipStego
    }, owner);

    const serverPubBuf = Buffer.from(hs.serverPublicKey, 'base64url');
    const serverPubKey = await crypto.webcrypto.subtle.importKey('raw', serverPubBuf, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const sharedBits = await crypto.webcrypto.subtle.deriveBits({ name: 'ECDH', public: serverPubKey }, clientKp.privateKey, 256);
    const hkdfBase = await crypto.webcrypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveBits']);
    const salt = Buffer.from(hs.hkdfSalt, 'base64url');

    const aesRaw = new Uint8Array(await crypto.webcrypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('dc-traj-aes-v2') }, hkdfBase, 256
    ));
    const whitenRaw = new Uint8Array(await crypto.webcrypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('dc-traj-whiten-v2') }, hkdfBase, 64
    ));
    const prngRaw = new Uint8Array(await crypto.webcrypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('dc-traj-prng-v2') }, hkdfBase, 64
    ));
    const aesCryptoKey = await crypto.webcrypto.subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const u32 = b => ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;

    return {
        uploadId: hs.uploadId,
        aesCryptoKey,
        aesKeyHex: Buffer.from(aesRaw).toString('hex'),
        whitenSeed: u32(whitenRaw),
        prngSeed: u32(prngRaw)
    };
}

test('trajectory upload: ECDH-P256 + full-frame whitening + Hamming FEC + PRNG skip-points restore exact bytes across lsb4, lsb2, direct', async () => {
    const fe = loadFrontendTrajectory({ withWebCrypto: true });
    const binaryPayload = Buffer.concat([
        Buffer.from('你好 Dragon Claw 🚀 ECDH + 白化 + FEC + 跳点隐写全栈测试\n', 'utf8'),
        crypto.randomBytes(2048),
        Buffer.from('{"ok":true,"tail":"exact-match-v2"}', 'utf8')
    ]);

    for (const mode of ['lsb4', 'lsb2', 'direct']) {
        const owner = 'default::tester';
        const ecdh = await performClientServerEcdh({ mode, fec: true, whiten: true, skipStego: true, owner });
        const file = makeFakeFile(`pro-${mode}.json`, binaryPayload, 'application/json');
        const built = await fe.buildTrajectoryFrame(file, {
            encrypt: true,
            ecdhSession: ecdh,
            whiten: true,
            whitenSeed: ecdh.whitenSeed
        });
        assert.equal(built.cipher, 'ECDH+AES-256-GCM');
        // Whitening hides the ST magic header completely on the wire frame!
        assert.ok(built.frame[0] !== 0x53 || built.frame[1] !== 0x54, `${mode}: ST header must be whitened`);

        const encoder = fe.createPointEncoder(built.frame, mode, { fec: true, skipStego: true, prngSeed: ecdh.prngSeed });
        let seq = 0;
        let lastRes = null;
        const exportedPoints = [];
        while (!encoder.done) {
            const batch = encoder.nextBatch(600);
            for (let i = 0; i < batch.coords.length; i += 2) {
                exportedPoints.push({ t: i, x: batch.coords[i], y: batch.coords[i + 1] });
            }
            const reqBody = { uploadId: ecdh.uploadId, seq, coords: batch.coords };
            lastRes = trajectory.receive(reqBody, owner);
            if (seq === 1) {
                // Idempotent duplicate seq retry
                assert.deepEqual(trajectory.receive(reqBody, owner), lastRes);
            }
            seq++;
        }

        assert.equal(lastRes.done, true, `${mode}: server signals completion`);
        assert.ok(lastRes.decoyPoints > 0, `${mode}: PRNG skip-point decoy points emitted`);

        const restored = trajectory.assemble(ecdh.uploadId, owner);
        assert.equal(restored.originalname, `pro-${mode}.json`);
        assert.equal(Buffer.compare(restored.buffer, binaryPayload), 0, `${mode}: exact byte restoration`);
        assert.equal(restored.trajectory.ecdh, true);
        assert.equal(restored.trajectory.whiten, true);
        assert.equal(restored.trajectory.fec, true);
        assert.equal(restored.trajectory.skipStego, true);
        assert.equal(restored.trajectory.crc32, built.crcHex);

        // Verify offline log verification (both server verifyLog and client decodeOfflineLog!)
        const logPayload = {
            mode,
            fec: true,
            whiten: true,
            skipStego: true,
            aesKeyHex: ecdh.aesKeyHex,
            whitenSeed: ecdh.whitenSeed,
            prngSeed: ecdh.prngSeed,
            points: exportedPoints
        };
        const serverVerified = trajectory.verifyLog(logPayload, owner);
        assert.equal(serverVerified.verified, true);
        assert.equal(serverVerified.size, binaryPayload.length);
        assert.equal(serverVerified.sha256, crypto.createHash('sha256').update(binaryPayload).digest('hex'));

        const localDecoded = await fe.decodeOfflineLog(logPayload);
        assert.equal(Buffer.compare(Buffer.from(localDecoded.bytes), binaryPayload), 0);
    }
});

test('trajectory upload: Hamming(7,4) FEC self-heals 1-pixel coordinate tampering while non-FEC blocks via CRC32', async () => {
    const fe = loadFrontendTrajectory({ withWebCrypto: true });
    const raw = Buffer.from('Self-healing Hamming(7,4) FEC verification payload! '.repeat(25), 'utf8');

    // 1. With FEC ON: inject 1px flips across 3 separate batches -> server heals ALL bits and restores exact file!
    const owner = 'default::fec-user';
    const ecdh = await performClientServerEcdh({ mode: 'lsb4', fec: true, whiten: true, skipStego: true, owner });
    const builtFec = await fe.buildTrajectoryFrame(makeFakeFile('healed.txt', raw, 'text/plain'), {
        encrypt: true,
        ecdhSession: ecdh,
        whiten: true,
        whitenSeed: ecdh.whitenSeed
    });
    const encFec = fe.createPointEncoder(builtFec.frame, 'lsb4', { fec: true, skipStego: true, prngSeed: ecdh.prngSeed });
    let seq = 0;
    while (!encFec.done) {
        const tamperOne = seq === 1 || seq === 2 || seq === 3;
        const batch = encFec.nextBatch(220, { tamperOne });
        trajectory.receive({ uploadId: ecdh.uploadId, seq, coords: batch.coords }, owner);
        seq++;
    }
    const healed = trajectory.assemble(ecdh.uploadId, owner);
    assert.ok(healed.trajectory.fecCorrectedBits >= 3, `expected >= 3 healed bits, got ${healed.trajectory.fecCorrectedBits}`);
    assert.equal(Buffer.compare(healed.buffer, raw), 0, 'healed file must match byte-for-byte');

    // 2. With FEC OFF: 1px tamper is blocked by CRC32
    const builtNoFec = await fe.buildTrajectoryFrame(makeFakeFile('blocked.txt', raw, 'text/plain'), { encrypt: true });
    const encNoFec = fe.createPointEncoder(builtNoFec.frame, 'lsb4', { fec: false, skipStego: false });
    const id2 = crypto.randomBytes(16).toString('hex');
    const b0 = encNoFec.nextBatch(100);
    trajectory.receive({ uploadId: id2, seq: 0, mode: 'lsb4', coords: b0.coords, passphrase: builtNoFec.passphrase }, owner);
    const b1 = encNoFec.nextBatch(encNoFec.totalPoints + 100, { tamperOne: true });
    trajectory.receive({ uploadId: id2, seq: 1, coords: b1.coords }, owner);
    assert.throws(() => trajectory.assemble(id2, owner), err => err.code === 'TRAJECTORY_CRC_MISMATCH' && err.statusCode === 400);
});

test('trajectory upload: packet-loss seq gap returns missingSeq and recovers cleanly on retransmit', async () => {
    const fe = loadFrontendTrajectory({ withWebCrypto: true });
    const raw = crypto.randomBytes(512);
    const owner = 'default::gap-user';
    const built = await fe.buildTrajectoryFrame(makeFakeFile('gap.bin', raw, 'application/octet-stream'), { encrypt: false });
    const encoder = fe.createPointEncoder(built.frame, 'lsb4', { fec: false, skipStego: false });
    const id = crypto.randomBytes(16).toString('hex');

    const b0 = encoder.nextBatch(300);
    const b1 = encoder.nextBatch(300);
    const b2 = encoder.nextBatch(encoder.totalPoints + 100);
    assert.ok(b2.coords.length > 0, 'third batch has coordinates');

    trajectory.receive({ uploadId: id, seq: 0, mode: 'lsb4', coords: b0.coords }, owner);
    // Simulate packet #1 dropped and packet #2 arriving out of order
    assert.throws(
        () => trajectory.receive({ uploadId: id, seq: 2, coords: b2.coords }, owner),
        err => err.code === 'TRAJECTORY_SEQ_GAP' && err.missingSeq === 1 && err.statusCode === 409
    );
    // Retransmit #1 then #2 -> restores cleanly
    trajectory.receive({ uploadId: id, seq: 1, coords: b1.coords }, owner);
    const finalRes = trajectory.receive({ uploadId: id, seq: 2, coords: b2.coords }, owner);
    assert.equal(finalRes.done, true);
    const restored = trajectory.assemble(id, owner);
    assert.equal(Buffer.compare(restored.buffer, raw), 0);
});

test('trajectory upload: FNV-XOR fallback (non-HTTPS), plain mode, wrong key, bad coords, tenant isolation and cancel', async () => {
    const feNoSubtle = loadFrontendTrajectory({ withWebCrypto: false });
    const raw = Buffer.from('HTTP intranet fallback content 中文测试 1234567890'.repeat(16), 'utf8');

    for (const encrypt of [true, false]) {
        const built = await feNoSubtle.buildTrajectoryFrame(makeFakeFile('notes.txt', raw, 'text/plain'), { encrypt });
        assert.equal(built.cipher, encrypt ? 'FNV-XOR' : 'plain');
        const encoder = feNoSubtle.createPointEncoder(built.frame, 'lsb4');
        const uploadId = crypto.randomBytes(16).toString('hex');
        const batch = encoder.nextBatch(encoder.totalPoints + 50);
        const progress = trajectory.receive({ uploadId, seq: 0, mode: 'lsb4', coords: batch.coords, passphrase: built.passphrase }, 'default::u1');
        assert.equal(progress.done, true);
        const restored = trajectory.assemble(uploadId, 'default::u1');
        assert.equal(Buffer.compare(restored.buffer, raw), 0);
    }

    // Wrong passphrase
    const fe = loadFrontendTrajectory({ withWebCrypto: true });
    const built = await fe.buildTrajectoryFrame(makeFakeFile('secret.txt', raw, 'text/plain'), { encrypt: true });
    const enc = fe.createPointEncoder(built.frame, 'direct');
    const all = enc.nextBatch(enc.totalPoints + 20);
    const id1 = crypto.randomBytes(16).toString('hex');
    trajectory.receive({ uploadId: id1, seq: 0, mode: 'direct', coords: all.coords, passphrase: 'wrong-key' }, 'default::u3');
    assert.throws(() => trajectory.assemble(id1, 'default::u3'), err => err.code === 'TRAJECTORY_DECRYPT_FAILED');

    // Out-of-range coordinate
    const id2 = crypto.randomBytes(16).toString('hex');
    assert.throws(
        () => trajectory.receive({ uploadId: id2, seq: 0, mode: 'lsb4', coords: [1024, 10] }, 'default::u3'),
        err => err.code === 'TRAJECTORY_COORD_INVALID'
    );

    // Cross-tenant isolation + cancel
    const id3 = crypto.randomBytes(16).toString('hex');
    runWithTenant('tenant-a', () => {
        trajectory.receive({ uploadId: id3, seq: 0, mode: 'lsb4', coords: [0x53, 0x54, 12, 34] }, 'tenant-a::alice');
    });
    runWithTenant('tenant-b', () => {
        assert.throws(
            () => trajectory.receive({ uploadId: id3, seq: 1, coords: [10, 20] }, 'tenant-a::alice'),
            err => err.code === 'TRAJECTORY_SESSION_EXPIRED'
        );
    });
    runWithTenant('tenant-a', () => {
        const res = trajectory.receive({ uploadId: id3, cancel: true }, 'tenant-a::alice');
        assert.equal(res.cancelled, true);
        assert.equal(trajectory._sessions.has(id3), false);
    });
});
