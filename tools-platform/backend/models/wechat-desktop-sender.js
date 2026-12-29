// macOS WeChat 实时发送驱动（类似三方桌面 Agent 辅助功能兜底方案）：
// 仅面向本机超级管理员的「我的微信」私有数据集，通过全局串行锁 + contact.db 唯一性校验
// + macOS 辅助功能 / ScreenCaptureKit + Vision OCR 三重确认目标会话后粘贴、读回校验并点击「发送」。
// 所有匹配与安全决策集中在纯 Node 逻辑里，可通过 fake driver 完整单测而不触碰真实微信。
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3');

const SOURCE = path.join(__dirname, 'wechat-ax.swift');
const VAULT_CONFIG = path.join(process.env.HOME || '', '.config/wechat-local-vault.json');
const MAX_MESSAGE_LENGTH = 4000;

const BLOCKED_USERNAMES = new Set([
    'fmessage', 'medianote', 'floatbottle', 'newsapp', 'weixin', 'notifymessage', 'tmessage',
    'qmessage', 'qqmail', 'qqsync', 'brandsessionholder', 'brandservicesessionholder',
    '@placeholder_foldgroup', 'notification_messages', 'opencustomerservicemsg',
    'officialaccounts', 'mphelper', 'exmail_tool'
]);

const SECTION_LABELS = {
    '最常使用': 'top', 'Top Hits': 'top', '最近使用': 'top',
    '联系人': 'contacts', 'Contacts': 'contacts',
    '企业微信联系人': 'wecom', 'WeCom Contacts': 'wecom',
    '群聊': 'groups', 'Group Chats': 'groups',
    '功能': 'features', 'Features': 'features',
    '聊天记录': 'history', 'Chat History': 'history',
    '收藏': 'favorites', 'Favorites': 'favorites',
    '公众号': 'official', 'Official Accounts': 'official',
    '服务号': 'service', 'Service Accounts': 'service',
    '搜一搜': 'websearch', '网络查找': 'websearch', 'Search': 'websearch'
};

function failure(code, message, status = 409) {
    return Object.assign(new Error(message), { code, status });
}

function execCmd(file, args, timeout = 25000) {
    return new Promise((resolve, reject) => {
        execFile(file, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
            if (error) reject(Object.assign(error, { stderr }));
            else resolve(stdout);
        });
    });
}

let buildingHelper = null;
async function helper() {
    if (process.platform !== 'darwin') {
        throw failure('WECHAT_UNSUPPORTED', '微信实时发送仅支持运行在 macOS 本机上的服务端', 400);
    }
    if (!buildingHelper) {
        buildingHelper = (async () => {
            const source = await fsp.readFile(SOURCE);
            const hash = crypto.createHash('sha256').update(source).digest('hex').slice(0, 16);
            const binary = path.join(os.tmpdir(), `dragon-wechat-ax-${hash}`);
            try {
                await fsp.access(binary);
                return binary;
            } catch { /* compile below */ }
            const work = path.join(os.tmpdir(), `dragon-wechat-ax-${process.pid}-${Date.now()}`);
            await fsp.writeFile(work + '.swift', source);
            try {
                await execCmd('/usr/bin/xcrun', ['swiftc', '-O', '-o', work, work + '.swift'], 180000);
            } catch (err) {
                throw failure('WECHAT_UNSUPPORTED', '需要 Xcode 命令行工具才能启用微信辅助发送（xcode-select --install）：' + String(err.stderr || err.message).slice(0, 160), 503);
            } finally {
                await fsp.rm(work + '.swift', { force: true }).catch(() => {});
            }
            await fsp.rename(work, binary);
            return binary;
        })().catch(error => {
            buildingHelper = null;
            throw error;
        });
    }
    return buildingHelper;
}

async function runNative(command, argument) {
    const bin = await helper();
    const args = argument ? [command, JSON.stringify(argument)] : [command];
    const output = await execCmd(bin, args, 25000).catch(error => {
        throw failure('WECHAT_UNAVAILABLE', 'Mac 微信辅助操作失败：' + String(error.stderr || error.message).slice(0, 200), 503);
    });
    let parsed;
    try {
        parsed = JSON.parse(output);
    } catch {
        throw failure('WECHAT_PROTOCOL', 'Mac 微信辅助工具返回了无法解析的结果', 500);
    }
    if (!parsed.ok) {
        throw failure(parsed.code || 'WECHAT_REJECTED', parsed.error || 'Mac 微信操作失败', parsed.code === 'AX_PERMISSION' || parsed.code === 'SCREEN_PERMISSION' ? 503 : 409);
    }
    return parsed;
}

const nativeDriver = {
    status: () => runNative('status'),
    prepare: () => runNative('prepare'),
    inspect: () => runNative('inspect'),
    search: query => runNative('search', { query }),
    clickResult: (screenX, screenY) => runNative('click-result', { screenX, screenY }),
    cancelSearch: () => runNative('cancel-search'),
    pasteAndSend: args => runNative('paste-and-send', args),
    restore: (previous, cancelSearch = false) => runNative('restore', { previous, cancelSearch })
};

// ---------- Text Normalization & Target Matching ----------

function normalizeTitle(text) {
    return String(text || '')
        .normalize('NFKC')
        // Remove emojis / pictographs / variation selectors / zero-width chars that OCR drops
        .replace(/[\u200B-\u200F\u202A-\u202E\uFE00-\uFE0F\u200D]/g, '')
        .replace(/\p{Extended_Pictographic}/gu, '')
        .replace(/[\s\u00A0]+/g, ' ')
        .trim()
        .toLowerCase();
}

function compactNormalized(text) {
    return normalizeTitle(text).replace(/\s+/g, '');
}

function extractWechatUsername(relativePath) {
    const match = String(relativePath || '').trim().match(/^wechat\/([A-Za-z0-9_@.-]{1,100})$/);
    return match ? match[1] : '';
}

function decryptedDirFromConfig(configPath = VAULT_CONFIG) {
    try {
        const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        return cfg.decrypted_dir || '';
    } catch {
        return '';
    }
}

function lookupContactInDb(wxUsername, decryptedDir = decryptedDirFromConfig()) {
    const dbFile = decryptedDir ? path.join(decryptedDir, 'contact', 'contact.db') : '';
    if (!wxUsername || !dbFile || !fs.existsSync(dbFile)) return Promise.resolve(null);
    return new Promise(resolve => {
        const db = new sqlite3.Database(dbFile, sqlite3.OPEN_READONLY, openErr => {
            if (openErr) return resolve(null);
            db.configure('busyTimeout', 3000);
            db.get(
                'SELECT username, alias, remark, nick_name, local_type, delete_flag FROM contact WHERE username = ?',
                [wxUsername],
                (err, row) => {
                    if (err || !row) {
                        db.close(() => {});
                        return resolve(null);
                    }
                    const isGroup = wxUsername.endsWith('@chatroom') || row.local_type === 2;
                    const displayName = String(row.remark || row.nick_name || '').trim();
                    const alias = String(row.alias || '').trim();
                    const finish = (memberCount, duplicateContacts) => {
                        db.close(() => {});
                        resolve({
                            username: row.username,
                            alias,
                            remark: String(row.remark || '').trim(),
                            nickName: String(row.nick_name || '').trim(),
                            displayName,
                            isGroup,
                            memberCount,
                            duplicateCount: duplicateContacts.length,
                            sameCountDuplicates: isGroup && memberCount > 0
                                ? duplicateContacts.filter(c => c.memberCount === memberCount).length
                                : duplicateContacts.length
                        });
                    };

                    const findDuplicates = (memberCount) => {
                        if (!displayName) return finish(memberCount, []);
                        // Query active contacts/groups sharing the same display name
                        db.all(
                            `SELECT c.username, c.local_type,
                                (SELECT COUNT(*) FROM chat_room cr JOIN chatroom_member cm ON cm.room_id = cr.id WHERE cr.username = c.username) AS member_cnt
                             FROM contact c
                             WHERE c.delete_flag = 0 AND c.local_type IN (1, 2)
                               AND (CASE WHEN c.remark != '' THEN c.remark ELSE c.nick_name END) = ?`,
                            [displayName],
                            (dupErr, dupRows) => {
                                const list = (!dupErr && Array.isArray(dupRows) ? dupRows : [])
                                    .filter(r => (isGroup ? (r.username.endsWith('@chatroom') || r.local_type === 2) : (!r.username.endsWith('@chatroom') && r.local_type === 1)))
                                    .map(r => ({ username: r.username, memberCount: Number(r.member_cnt || 0) }));
                                finish(memberCount, list);
                            }
                        );
                    };

                    if (isGroup) {
                        db.get(
                            'SELECT COUNT(cm.member_id) AS cnt FROM chat_room cr LEFT JOIN chatroom_member cm ON cm.room_id = cr.id WHERE cr.username = ?',
                            [wxUsername],
                            (cntErr, cntRow) => findDuplicates(!cntErr && cntRow ? Number(cntRow.cnt || 0) : 0)
                        );
                    } else {
                        findDuplicates(0);
                    }
                }
            );
        });
    });
}

function buildTargetPlan(conversation, contact) {
    const wxUsername = extractWechatUsername(conversation && conversation.relative_path);
    if (!wxUsername) {
        throw failure('WECHAT_TARGET_INVALID', '当前会话不是可发送的微信会话', 400);
    }
    if (wxUsername.startsWith('gh_') || wxUsername.startsWith('@') || BLOCKED_USERNAMES.has(wxUsername)) {
        throw failure('WECHAT_TARGET_UNSUPPORTED', '不支持向系统通知或公众号会话发送消息', 400);
    }
    const isGroup = wxUsername.endsWith('@chatroom') || conversation.conversation_type === 'group' || conversation.conversation_type === 'discussion';
    const isFileHelper = wxUsername === 'filehelper';
    const displayName = String((contact && contact.displayName) || conversation.display_name || '').trim();
    const alias = !isGroup && contact && contact.alias ? String(contact.alias).trim() : '';
    const memberCount = isGroup && contact && contact.memberCount > 0 ? contact.memberCount : 0;
    const duplicateCount = contact ? Number(contact.duplicateCount || 0) : 0;
    const sameCountDuplicates = contact ? Number(contact.sameCountDuplicates || 0) : 0;

    if (!displayName || displayName === wxUsername) {
        throw failure('WECHAT_TARGET_UNNAMED', isGroup
            ? '该群聊尚未设置群名称，为防止发错群暂不支持自动发送；请先在微信给该群命名'
            : '该联系人缺少可识别的昵称或备注，暂不支持自动发送', 400);
    }
    if (!isGroup && !alias && duplicateCount > 1) {
        throw failure('WECHAT_TARGET_AMBIGUOUS', `通讯录中有 ${duplicateCount} 个同名联系人「${displayName}」且未设置唯一微信号，为避免发错人已中止发送；请先在微信给对方设置唯一备注`, 409);
    }
    if (isGroup && sameCountDuplicates > 1) {
        throw failure('WECHAT_TARGET_AMBIGUOUS', `通讯录中存在 ${sameCountDuplicates} 个同名且人数相同的群聊「${displayName}」，为避免发错群已中止发送；请先在微信区分群名称`, 409);
    }

    const searchQuery = alias || displayName;
    return {
        username: wxUsername,
        displayName,
        alias,
        isGroup,
        isFileHelper,
        memberCount,
        duplicateCount,
        searchQuery,
        searchedByAlias: Boolean(alias)
    };
}

function parseHeader(inspection) {
    const winW = Number(inspection?.windowFrame?.width || 0);
    const items = Array.isArray(inspection?.headerItems) ? inspection.headerItems : [];
    // Left icon bar (~60pt) + chat list (~260-340pt) occupies the left side; chat header starts right of search box.
    const searchBox = items.find(i => /搜索|search/i.test(String(i.text || '')) && Number(i.x) < Math.max(360, winW * 0.35));
    const minHeaderX = searchBox
        ? Math.max(Number(searchBox.x) + Number(searchBox.width || 0) + 45, 330)
        : Math.max(330, winW * 0.22);
    const maxHeaderX = winW > 0 ? winW - 50 : 2000;
    const candidates = items.filter(i => Number(i.x) >= minHeaderX && Number(i.x) <= maxHeaderX && Number(i.y) <= 52);
    if (!candidates.length) return { raw: '', headerX: minHeaderX };
    const topY = Math.min(...candidates.map(i => Number(i.y)));
    const topLine = candidates
        .filter(i => Math.abs(Number(i.y) - topY) <= 18)
        .sort((a, b) => Number(a.x) - Number(b.x));
    return {
        raw: topLine.map(i => String(i.text || '').trim()).join(' ').trim(),
        headerX: Number(topLine[0].x)
    };
}

function charOverlapRatio(a, b) {
    if (!a || !b) return 0;
    const counts = new Map();
    for (const ch of a) counts.set(ch, (counts.get(ch) || 0) + 1);
    let shared = 0;
    for (const ch of b) {
        const left = counts.get(ch) || 0;
        if (left > 0) {
            shared += 1;
            counts.set(ch, left - 1);
        }
    }
    return (2 * shared) / (a.length + b.length);
}

function matchHeader(inspection, target, { verifiedByAlias = false } = {}) {
    const { raw, headerX } = parseHeader(inspection);
    if (!raw) return { matched: false, raw: '', headerX };

    let titlePart = raw;
    let parsedCount = null;
    if (target.isGroup) {
        const m = raw.match(/^(.*?)\s*[（(]\s*(\d+)\s*[)）]\s*$/);
        if (m) {
            titlePart = m[1].trim();
            parsedCount = Number(m[2]);
        }
        if (parsedCount !== null && target.memberCount > 0) {
            const tolerance = target.duplicateCount > 1 ? 0 : 1;
            if (Math.abs(parsedCount - target.memberCount) > tolerance) {
                return { matched: false, raw, headerX, reason: `群人数不匹配（窗口显示 ${parsedCount} 人，目标为 ${target.memberCount} 人）` };
            }
        }
    }

    const expectedCompact = compactNormalized(target.displayName);
    const actualCompact = compactNormalized(titlePart);
    if (!expectedCompact || !actualCompact) {
        return { matched: false, raw, headerX };
    }
    if (actualCompact === expectedCompact) {
        return { matched: true, raw, headerX, exact: true };
    }
    // WeChat truncates long titles in the header with "..." or "…"
    const trimmedEllipsis = actualCompact.replace(/(?:\.{2,}|…+)$/, '');
    if (trimmedEllipsis.length >= 4 && trimmedEllipsis !== actualCompact && expectedCompact.startsWith(trimmedEllipsis)) {
        return { matched: true, raw, headerX, exact: false };
    }
    // Only when we already clicked a uniquely matched `微信号：<alias>` row in the search popup,
    // allow minor single-character Vision OCR glyph variance (e.g., 亚亚 vs 亚业).
    if (verifiedByAlias && charOverlapRatio(expectedCompact, actualCompact) >= 0.6) {
        return { matched: true, raw, headerX, exact: false };
    }
    return { matched: false, raw, headerX };
}

function locateComposerAndSend(inspection, headerX = 360) {
    if (inspection?.locked) {
        throw failure('WECHAT_LOCKED', 'Mac 微信当前已锁定或未登录，请先在 Mac 上解锁微信后重试', 409);
    }
    const winFrame = inspection?.windowFrame;
    if (!winFrame || !winFrame.width || !winFrame.height) {
        throw failure('WECHAT_NO_WINDOW', '无法定位 Mac 微信主窗口', 409);
    }
    const winW = Number(winFrame.width);
    const winH = Number(winFrame.height);
    const items = Array.isArray(inspection?.composerItems) ? inspection.composerItems : [];
    const sendButtons = items.filter(item => {
        const text = String(item.text || '').trim();
        return (text === '发送' || text === '发送(S)' || text.toLowerCase() === 'send')
            && Number(item.x) > winW * 0.55
            && Number(item.y) > winH * 0.65;
    });
    const sendBtn = sendButtons.length === 1 ? sendButtons[0] : null;
    // WeChat 4.x's empty-state 发送 button is low-contrast gray and may only become OCR-visible
    // once text is pasted (when it turns bright green); when not pre-detected, paste-and-send
    // locates the lit green 发送 button right after paste & readback confirmation.
    const composerRelX = sendBtn
        ? Math.min(Math.max(headerX + 80, winW * 0.36), Number(sendBtn.x) - 100)
        : Math.min(Math.max(headerX + 100, winW * 0.42), winW - 180);
    const composerRelY = sendBtn
        ? Math.max(winH * 0.55, Number(sendBtn.y) - 52)
        : Math.max(winH * 0.55, winH - 100);
    return {
        sendX: sendBtn ? Number(sendBtn.screenX) : null,
        sendY: sendBtn ? Number(sendBtn.screenY) : null,
        composerX: Number(winFrame.x) + composerRelX,
        composerY: Number(winFrame.y) + composerRelY
    };
}

function detectSection(text) {
    const trimmed = String(text || '').trim();
    if (SECTION_LABELS[trimmed]) return SECTION_LABELS[trimmed];
    return '';
}

function pickSearchResult(searchResp, target) {
    if (!searchResp?.foundPopup || !Array.isArray(searchResp.items) || !searchResp.items.length) {
        throw failure('WECHAT_TARGET_NOT_FOUND', `在 Mac 微信搜索「${target.searchQuery}」未出现候选列表，未发送`, 409);
    }
    const allowedSections = target.isFileHelper
        ? new Set(['features', 'top', 'contacts'])
        : target.isGroup
            ? new Set(['groups', 'top'])
            : new Set(['contacts', 'wecom', 'top']);
    const preferredSection = target.isFileHelper ? 'features' : target.isGroup ? 'groups' : 'contacts';

    // Walk items top-to-bottom tracking current section header (left margin relX < 68)
    let currentSection = '';
    const scoped = [];
    for (const item of searchResp.items) {
        const text = String(item.text || '').trim();
        const relX = Number(item.x || 0);
        const sec = relX < 68 ? detectSection(text) : '';
        if (sec) {
            currentSection = sec;
            continue;
        }
        if (!allowedSections.has(currentSection)) continue;
        // Skip footer links like "查看全部（16）" or group-member subtitle lines ("包含：...")
        if (relX < 68 || /^查看全部|^Show all|^包含[：:]/i.test(text)) continue;
        scoped.push({ ...item, section: currentSection, text });
    }

    // 1. Exact unique WeChat alias subtitle match inside Contacts / Top Hits
    if (target.searchedByAlias && target.alias) {
        const aliasLower = target.alias.toLowerCase();
        const aliasRegex = new RegExp(`(?:微信号|wechat\\s*id)[：:\\s]*${aliasLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\b)`, 'i');
        const aliasHits = scoped.filter(item => item.section !== 'groups' && (aliasRegex.test(item.text) || item.text.toLowerCase() === aliasLower));
        if (aliasHits.length === 1) {
            const hit = aliasHits[0];
            return { screenX: Number(hit.screenX), screenY: Number(hit.screenY) - 10, verifiedByAlias: true };
        }
        if (aliasHits.length > 1) {
            throw failure('WECHAT_TARGET_AMBIGUOUS', `微信搜索中命中多个包含微信号「${target.alias}」的结果，为安全起见未发送`, 409);
        }
    }

    // 2. Match by normalized displayName within allowed sections
    const expectedCompact = compactNormalized(target.displayName);
    const nameMatches = scoped.filter(item => {
        const actual = compactNormalized(item.text);
        if (!actual) return false;
        if (actual === expectedCompact) return true;
        const stripped = actual.replace(/(?:\.{2,}|…+)$/, '');
        return stripped.length >= 4 && stripped !== actual && expectedCompact.startsWith(stripped);
    });

    const preferredMatches = nameMatches.filter(m => m.section === preferredSection);
    const finalMatches = preferredMatches.length ? preferredMatches : nameMatches;

    if (finalMatches.length === 0) {
        throw failure('WECHAT_TARGET_NOT_FOUND', `在 Mac 微信的「${target.isGroup ? '群聊' : '联系人'}」搜索结果中未找到「${target.displayName}」，未发送`, 409);
    }
    if (finalMatches.length > 1) {
        throw failure('WECHAT_TARGET_AMBIGUOUS', `在 Mac 微信搜索结果中存在 ${finalMatches.length} 个同名项「${target.displayName}」，为避免发错已取消发送`, 409);
    }
    return {
        screenX: Number(finalMatches[0].screenX),
        screenY: Number(finalMatches[0].screenY),
        verifiedByAlias: false
    };
}

// ---------- Serialization Lock & High-level Send ----------

let activeSend = false;

async function status({ driver = nativeDriver, platform = process.platform } = {}) {
    if (platform !== 'darwin') {
        return { canSend: false, running: false, trusted: false, screenCapture: false, platform, reason: '微信实时发送仅支持 macOS 本机服务端' };
    }
    try {
        const st = await driver.status();
        if (!st.trusted) {
            return { canSend: false, running: Boolean(st.running), trusted: false, screenCapture: Boolean(st.screenCapture), platform, reason: '需要 macOS 辅助功能权限：请在“系统设置 → 隐私与安全性 → 辅助功能”中允许运行平台服务的程序' };
        }
        if (!st.screenCapture) {
            return { canSend: false, running: Boolean(st.running), trusted: true, screenCapture: false, platform, reason: '需要 macOS 录屏权限以核验聊天标题：请在“系统设置 → 隐私与安全性 → 录屏与系统录音”中允许运行平台服务的程序' };
        }
        if (!st.running) {
            return { canSend: false, running: false, trusted: true, screenCapture: true, platform, reason: 'Mac 微信未运行，请先打开并登录微信' };
        }
        return { canSend: true, running: true, trusted: true, screenCapture: true, platform, reason: 'Mac 微信就绪：发送时将短暂切至微信并核验会话后自动切回' };
    } catch (error) {
        return { canSend: false, running: false, trusted: false, screenCapture: false, platform, reason: error.message || 'Mac 微信辅助通道不可用' };
    }
}

async function sendToConversation(conversation, rawText, options = {}) {
    const driver = options.driver || nativeDriver;
    const lookupContact = options.lookupContact || lookupContactInDb;
    const dryRun = options.dryRun === true;
    const platform = options.platform || process.platform;

    if (platform !== 'darwin') {
        throw failure('WECHAT_UNSUPPORTED', '微信实时发送仅支持 macOS 本机服务端', 400);
    }
    if (typeof rawText !== 'string' || !rawText.trim()) {
        throw failure('WECHAT_EMPTY', '消息内容不能为空', 400);
    }
    const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (text.length > MAX_MESSAGE_LENGTH) {
        throw failure('WECHAT_TOO_LONG', `单条微信消息不能超过 ${MAX_MESSAGE_LENGTH} 字`, 400);
    }
    if (text.includes('\0')) {
        throw failure('WECHAT_INVALID_TEXT', '消息包含非法空字符', 400);
    }

    const wxUsername = extractWechatUsername(conversation && conversation.relative_path);
    const contact = wxUsername ? await lookupContact(wxUsername) : null;
    const target = buildTargetPlan(conversation, contact);

    if (activeSend) {
        throw failure('WECHAT_BUSY', '本机正在发送另一条微信消息，请稍候片刻再试', 409);
    }
    activeSend = true;
    let previous = '';
    let searchOpen = false;
    try {
        let view = await driver.prepare();
        previous = view.previous || '';

        if (view.locked) {
            throw failure('WECHAT_LOCKED', 'Mac 微信当前已锁定或未登录，请先在 Mac 上解锁微信后重试', 409);
        }

        // Fast path: WeChat is already open to the exact target conversation (and target has no duplicate names)
        let headerCheck = target.duplicateCount <= 1 ? matchHeader(view, target) : { matched: false, raw: '', headerX: 360 };
        let alreadyOpen = headerCheck.matched;
        let verifiedByAlias = false;

        if (!alreadyOpen) {
            searchOpen = true;
            const searchResp = await driver.search(target.searchQuery);
            const picked = pickSearchResult(searchResp, target);
            verifiedByAlias = picked.verifiedByAlias;
            view = await driver.clickResult(picked.screenX, picked.screenY);
            searchOpen = false;
            headerCheck = matchHeader(view, target, { verifiedByAlias });
            if (!headerCheck.matched) {
                const detail = headerCheck.reason || `打开的微信窗口标题「${headerCheck.raw || '未识别'}」与目标「${target.displayName}」不符`;
                throw failure('WECHAT_TARGET_UNCONFIRMED', `${detail}，已中止发送`, 409);
            }
        }

        const coords = locateComposerAndSend(view, headerCheck.headerX);
        const sent = await driver.pasteAndSend({
            text,
            composerX: coords.composerX,
            composerY: coords.composerY,
            sendX: coords.sendX,
            sendY: coords.sendY,
            previous,
            dryRun
        });
        previous = ''; // paste-and-send already restored previous frontmost app
        return {
            ok: true,
            dryRun,
            alreadyOpen,
            verifiedByAlias,
            composerCleared: Boolean(sent.composerCleared),
            target: { username: target.username, displayName: target.displayName, isGroup: target.isGroup },
            sentAt: new Date().toISOString()
        };
    } catch (error) {
        if (previous) {
            await driver.restore(previous, searchOpen).catch(() => {});
        } else if (searchOpen) {
            await driver.cancelSearch().catch(() => {});
        }
        throw error;
    } finally {
        activeSend = false;
    }
}

module.exports = {
    MAX_MESSAGE_LENGTH,
    buildTargetPlan,
    compactNormalized,
    extractWechatUsername,
    helper,
    locateComposerAndSend,
    lookupContactInDb,
    matchHeader,
    normalizeTitle,
    parseHeader,
    pickSearchResult,
    sendToConversation,
    status
};
