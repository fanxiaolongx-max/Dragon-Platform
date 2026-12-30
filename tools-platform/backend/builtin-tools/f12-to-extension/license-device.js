// F12 插件的「一个浏览器一个 License」：设备身份与申请邮件。随插件打包（普通插件与 Chrome Capture 共用）。
// 浏览器不允许插件读取硬件标识，因此由插件自己生成一把不可导出的私钥存在 IndexedDB，
// 设备码 = 公钥指纹。License 绑定该指纹，复制 License 或插件存储数据到别处都无法通过校验。
(function initF12LicenseDevice(root, factory) {
  const api = factory();
  // 打包器把同一份代码写进插件包
  api.source = () => `globalThis.F12LicenseDevice = (${factory.toString()})();\n`;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.F12LicenseDevice = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createF12LicenseDevice() {
  'use strict';
  const PREFIX = 'F12D1';
  const DB_NAME = 'f12-license-device';
  const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' };
  const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
  const MAX_MAILTO_LENGTH = 1900; // Windows 打开外部链接上限约 2081 字符
  let identityPromise = null;

  const encode = bytes => {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  };
  const sha256 = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const checksum = async id => [...await sha256(`${PREFIX}.${id}`)].slice(0, 3).map(byte => byte.toString(16).padStart(2, '0')).join('');
  const request = operation => new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });

  async function openStore() {
    const opening = indexedDB.open(DB_NAME, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('keys');
    return request(opening);
  }

  async function loadKeyPair() {
    const db = await openStore();
    try {
      const read = () => request(db.transaction('keys').objectStore('keys').get('device'));
      const saved = await read();
      if (saved) return saved;
      const created = await crypto.subtle.generateKey(ALGORITHM, false, ['sign', 'verify']);
      // add 而不是 put：两个窗口同时首次打开时只有一个写入成功，另一个改用已写入的那把
      await request(db.transaction('keys', 'readwrite').objectStore('keys').add(created, 'device')).catch(() => {});
      return await read() || created;
    } finally { db.close(); }
  }

  function identity() {
    if (!identityPromise) {
      identityPromise = (async () => {
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        const pair = await loadKeyPair();
        const { crv, kty, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
        const id = encode(await sha256(JSON.stringify({ crv, kty, x, y })));
        // 证明本机确实持有私钥，而不是只复制了公钥
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        const signature = await crypto.subtle.sign(SIGN, pair.privateKey, challenge);
        if (!await crypto.subtle.verify(SIGN, pair.publicKey, signature, challenge)) throw new Error('device key mismatch');
        return { id, code: `${PREFIX}.${id}.${await checksum(id)}` };
      })();
      identityPromise.catch(() => { identityPromise = null; });
    }
    return identityPromise;
  }

  /** 返回空串表示通过；required 为真时拒绝没有绑定设备的共用 License */
  async function check(payload, required) {
    const bound = payload && payload.deviceId;
    if (!bound) return required ? 'deviceRequired' : '';
    try { return (await identity()).id === bound ? '' : 'wrongDevice'; } catch (_) { return 'deviceUnavailable'; }
  }

  async function reachable(url) {
    if (!url) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: controller.signal });
      return true;
    } catch (_) { return false; } finally { clearTimeout(timer); }
  }

  /** 收件人随网络自动选择：公司内网服务可达，或公网授权服务器不可达时，用公司邮箱 */
  async function recipient(contact) {
    if (!contact.emailIntranet) return contact.email;
    const [inside, outside] = await Promise.all([
      reachable(contact.intranetHost && `https://${contact.intranetHost}/`), reachable(contact.adminUrl)
    ]);
    return inside || !outside ? contact.emailIntranet : contact.email;
  }

  async function prepareMail({ contact, product, version, applicant }) {
    const name = String(applicant || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const { code } = await identity();
    const email = await recipient(contact);
    const subject = `[F12 License 申请] ${product} - ${name}`;
    const query = new URLSearchParams({ view: 'f12Issue', product, label: name, device: code });
    const lines = [
      '您好，申请 F12 插件 License，信息如下：', '',
      `插件名称：${product}`, `插件版本：${version || '-'}`, `申请人：${name}`,
      `申请时间：${new Date().toLocaleString()}`, '设备码：', code
    ];
    const link = ['', `管理员签发入口：${contact.adminUrl}?${query}`];
    const url = body => `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.join('\r\n'))}`;
    const full = url([...lines, ...link]);
    return {
      email,
      url: full.length <= MAX_MAILTO_LENGTH ? full : url(lines),
      text: `收件人：${email}\n主题：${subject}\n\n${[...lines, ...link].join('\n')}`
    };
  }

  return { PREFIX, check, identity, prepareMail, recipient };
});
