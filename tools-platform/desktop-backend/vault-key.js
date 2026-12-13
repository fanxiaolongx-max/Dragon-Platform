// 保险箱主密钥：safeStorage 只在主进程可用。后端进程启动前，主进程在这里解开（或首次生成）主密钥，
// 通过私有消息通道交给后端进程。文件布局与 backend/models/password-vault.js 完全一致。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function usableStorage(safeStorage) {
    try {
        if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function' || !safeStorage.isEncryptionAvailable()) return null;
        const backend = safeStorage.getSelectedStorageBackend?.();
        if (backend === 'basic_text') return null;
        return { storage: safeStorage, backend: backend || '' };
    } catch (_error) { return null; }
}

function prepareVaultKey({ safeStorage, dataDir, fsImpl = fs, log = () => {} }) {
    const usable = usableStorage(safeStorage);
    if (!usable) return { available: false };
    const directory = path.join(path.resolve(dataDir), 'vault');
    const sealedFile = path.join(directory, 'master.key.sealed');
    const plainFile = path.join(directory, 'master.key');
    try {
        if (fsImpl.existsSync(sealedFile)) {
            try {
                return { available: true, backend: usable.backend, plaintext: usable.storage.decryptString(fsImpl.readFileSync(sealedFile)) };
            } catch (error) {
                // 与原来一致：后端会报“保险箱密钥无法在这台电脑上解开”
                log(`[Vault] 无法解开保险箱主密钥：${error.message || error}`);
                return { available: true, backend: usable.backend, plaintext: null };
            }
        }
        // 旧的明文密钥：后端自己读，不需要系统密码库
        if (fsImpl.existsSync(plainFile)) return { available: true, backend: usable.backend, plaintext: null };
        // 首次使用：在主进程生成并封存，后端进程只需要解密
        const plaintext = crypto.randomBytes(32).toString('base64');
        fsImpl.mkdirSync(directory, { recursive: true });
        fsImpl.writeFileSync(sealedFile, usable.storage.encryptString(plaintext), { mode: 0o600 });
        return { available: true, backend: usable.backend, plaintext };
    } catch (error) {
        log(`[Vault] 准备保险箱主密钥失败：${error.message || error}`);
        // 系统密码库可用但写入失败：不要让后端退回明文密钥，宁可暂时无法解锁
        return { available: true, backend: usable.backend, plaintext: null };
    }
}

module.exports = { prepareVaultKey };
