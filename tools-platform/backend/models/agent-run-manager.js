// Dragon Claw 工作区：智能体会话与运行（内存态）。
// - session：按 agentSessionId 保存根目录、权限模式、会话级“总是允许”、变更记录和上一轮工具转录；
// - run：一次 /api/ai/chat 流式请求内的工具循环，含审批等待、中止清理；
// - 审批由另一条 HTTP 请求 resolveApproval() 纯内存结算，不触碰数据库，避免租户上下文混用。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const toolsService = require('./agent-tools-service');
const toolRegistry = require('./agent-tool-registry');
const agentLoop = require('./agent-loop');
const skillCatalogContract = require('./ai-skill-catalog-contract');
const scriptService = require('./agent-script-service');
const contextStats = require('./agent-context-stats');
const { AgentChangeLog } = require('./agent-change-log');
const guard = require('./agent-path-guard');
const boundary = require('./team-boundary');
const transcriptRepo = require('./agent-transcript-repository');
const commandGuard = require('./agent-command-guard');
const dangerRules = require('./agent-danger-rules');
const approvalMemory = require('./agent-approval-memory');
const changeRepo = require('./agent-change-repository');
const { redactText, redactValue } = require('./ai-sensitive-data');
const approvalInbox = require('./agent-approval-inbox');

const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const SESSION_IDLE_MS = 6 * 60 * 60 * 1000;
const TEMP_WORKSPACE_TTL_HOURS = 24;
const TEMP_WORKSPACE_TTL_MS = TEMP_WORKSPACE_TTL_HOURS * 60 * 60 * 1000;
const MAX_SESSIONS = 50;
const PERMISSION_MODES = ['ask', 'auto', 'full'];
const DIRECTORY_CONTEXT_ENTRIES = 200;

const sessions = new Map();
const scratchAliases = new Map();
const timedMetaDirs = new Set();
const runs = new Map();
const pendingApprovals = new Map();

function normalizePermissionMode(value) {
    return PERMISSION_MODES.includes(value) ? value : 'ask';
}

function managerError(code, message, statusCode = 400) {
    const error = new Error(message);
    error.code = code;
    error.statusCode = statusCode;
    return error;
}

function defaultTimedScratchBaseDir() {
    return path.join(require('os').tmpdir(), 'dragon-claw-scratch', 'timed');
}

function sweepTimedScratchRoots(now = Date.now()) {
    const dirsToScan = new Set([defaultTimedScratchBaseDir(), ...timedMetaDirs]);
    for (const parentDir of dirsToScan) {
        let entries;
        try {
            entries = fs.readdirSync(parentDir, { withFileTypes: true });
        } catch (_error) {
            continue;
        }
        for (const entry of entries) {
            if (!entry.isFile() || !entry.name.endsWith('.ttl.json')) continue;
            const metaPath = path.join(parentDir, entry.name);
            const targetDir = metaPath.slice(0, -'.ttl.json'.length);
            let meta;
            try {
                meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            } catch (_error) {
                continue;
            }
            if (!meta || Number(meta.expiresAt) > now) continue;
            if ([...sessions.values()].some(session => session.activeRun && guard.samePath(session.root, targetDir))) continue;
            for (const [id, session] of sessions) {
                if (!session.activeRun && guard.samePath(session.root, targetDir)) sessions.delete(id);
            }
            try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch (_error) { /* best effort */ }
            try { fs.rmSync(metaPath, { force: true }); } catch (_error) { /* best effort */ }
        }
    }
}

function sweepSessions() {
    const now = Date.now();
    for (const [id, session] of sessions) {
        if (session.activeRun) continue;
        if (now - session.lastUsedAt > SESSION_IDLE_MS) sessions.delete(id);
    }
    if (sessions.size > MAX_SESSIONS) {
        [...sessions.entries()]
            .filter(([, session]) => !session.activeRun)
            .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)
            .slice(0, sessions.size - MAX_SESSIONS)
            .forEach(([id]) => sessions.delete(id));
    }
    sweepTimedScratchRoots(now);
}
const sweepTimer = setInterval(sweepSessions, 10 * 60 * 1000);
if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

function ownerKey(user, tenantId) {
    return `${String(tenantId || 'default')}::${String(user && user.username || '')}`;
}

/** 取得或创建会话；根目录变化时重置变更记录与转录。 */
// 账号权限：管理员拥有全部权限；其他账号只读（只能查看、搜索文件）
function isAdminUser(user) {
    return Boolean(user && user.role === 'admin');
}

function configureClientExecutionMode(session, { mobileClient = false, supportsApproval = false, permissionMode } = {}) {
    if (!session) return session;
    const explicitMode = permissionMode ? normalizePermissionMode(permissionMode) : null;
    if (explicitMode) session.permissionMode = explicitMode;
    if (mobileClient) {
        session.mobileClient = true;
        session.supportsApproval = Boolean(supportsApproval);
        if (supportsApproval) {
            // 新版移动端支持交互式审批卡：保留用户选择的模式（首次默认 auto，确认「本对话完全访问」后升级并保持 full）
            session.unattended = false;
        } else {
            // 兼容旧版移动端（无审批弹窗 UI）：若请求显式要求 ask，保留 ask 且无审批能力时拒绝执行；
            // 仅在未显式要求 ask 且非只读时，才使用 full + unattended 执行常规安全命令，危险操作按 unattended 拦截
            if (explicitMode === 'ask') {
                session.permissionMode = 'ask';
            } else if (!session.readOnly) {
                session.permissionMode = 'full';
            }
            session.unattended = true;
        }
    } else if (!session.channelSession) {
        session.mobileClient = false;
        session.supportsApproval = true;
        session.unattended = false;
    }
    return session;
}

function userMobileWorkspaceRoot({ user, tenantId } = {}) {
    const safeUser = String(user?.username || 'user').trim().replace(/[^a-z0-9._-]/gi, '_').slice(0, 64) || 'user';
    if (boundary.isConfined(user, tenantId)) {
        return path.join(boundary.workspaceRoot(tenantId), safeUser);
    }
    const baseRoot = process.env.TOOLS_MOBILE_WORKSPACE_ROOT
        ? path.resolve(process.env.TOOLS_MOBILE_WORKSPACE_ROOT)
        : process.env.TOOLS_DATA_DIR
            ? path.join(path.dirname(path.resolve(process.env.TOOLS_DATA_DIR)), 'mobile-workspaces')
            : path.join(require('os').homedir(), 'DragonClaw', 'workspaces');
    return path.join(baseRoot, safeUser);
}

function mobileOwnedAgentId(user, tenantId, chatSessionId) {
    const owner = ownerKey(user, tenantId);
    const chatHash = crypto.createHash('sha256').update(`${owner}\n${chatSessionId || 'mobile-default'}`).digest('hex').slice(0, 24);
    return `mobile-${chatHash}`;
}

function ensureMobileOwnedSession({ user, tenantId, chatSessionId, permissionMode = 'auto', supportsApproval = false } = {}) {
    const root = userMobileWorkspaceRoot({ user, tenantId });
    try {
        fs.mkdirSync(root, { recursive: true });
        if (!fs.statSync(root).isDirectory()) throw new Error('mobile workspace path is not a directory');
    } catch (_error) {
        return ensureScratchSession({ user, tenantId, chatSessionId, permissionMode, mobileClient: true, supportsApproval });
    }
    const aliased = scratchAliases.get(`${ownerKey(user, tenantId)}\n${chatSessionId || ''}`);
    const agentId = aliased || mobileOwnedAgentId(user, tenantId, chatSessionId);
    const session = ensureSession({ agentSessionId: agentId, user, tenantId, root, permissionMode });
    session.scratch = false;
    session.mobileOwnedWorkspace = true;
    return configureClientExecutionMode(session, { mobileClient: true, supportsApproval, permissionMode });
}

function scratchAgentId(user, tenantId, chatSessionId) {
    const owner = ownerKey(user, tenantId);
    const chatHash = crypto.createHash('sha256').update(`${owner}\n${chatSessionId || 'new'}`).digest('hex').slice(0, 24);
    return `scratch-${chatHash}`;
}

function existingScratchSession({ user, tenantId, chatSessionId } = {}) {
    if (!user || !chatSessionId) return null;
    const owner = ownerKey(user, tenantId);
    const aliasedId = scratchAliases.get(`${owner}\n${chatSessionId}`);
    const session = getSession(aliasedId || scratchAgentId(user, tenantId, chatSessionId), user, tenantId)
        || getSession(mobileOwnedAgentId(user, tenantId, chatSessionId), user, tenantId);
    return (session?.scratch || session?.mobileOwnedWorkspace) ? session : null;
}

function bindScratchChatId({ session, user, tenantId, chatSessionId } = {}) {
    if ((!session?.scratch && !session?.mobileOwnedWorkspace) || !user || !chatSessionId) return;
    scratchAliases.set(`${ownerKey(user, tenantId)}\n${chatSessionId}`, session.id);
    if (scratchAliases.size > MAX_CHAT_SESSIONS) scratchAliases.delete(scratchAliases.keys().next().value);
}

async function resumeSavedSession({ agentSessionId = '', root = '', user, tenantId, chatSessionId = '', mobileClient = false, supportsApproval = false, permissionMode } = {}) {
    if (!root || !user) return null;
    try {
        if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return null;
    } catch (_error) {
        return null;
    }
    const owner = ownerKey(user, tenantId);
    const fallbackId = `resume-${crypto.createHash('sha256').update(`${owner}\n${chatSessionId || root}`).digest('hex').slice(0, 24)}`;
    const sessionId = /^[\w-]{8,100}$/.test(String(agentSessionId || '')) ? String(agentSessionId) : fallbackId;
    try {
        let session = await restoreSession(sessionId, user, tenantId, root);
        if (!session) {
            let savedMode = permissionMode;
            if (!savedMode) {
                const savedTranscript = await transcriptRepo.load(sessionId).catch(() => null);
                if (savedTranscript && savedTranscript.owner === owner && savedTranscript.root === guard.normalizeRoot(root)) {
                    savedMode = savedTranscript.permissionMode;
                }
            }
            session = ensureSession({ agentSessionId: sessionId, user, tenantId, root, permissionMode: savedMode });
        }
        return configureClientExecutionMode(session, { mobileClient, supportsApproval, permissionMode });
    } catch (_error) {
        return null;
    }
}

/**
 * 没选工作目录、但需要文件 / 命令时使用的隐藏临时目录：每个租户账号一个（跨对话保留文件，系统临时目录下，用户不可见），
 * 智能体会话按对话区分。权限模式为「帮我批准」：文件写入自动执行，命令与删除仍弹审批卡。
 */
function ensureScratchSession({ user, tenantId, chatSessionId, permissionMode = 'auto', mobileClient = false, supportsApproval = false }) {
    const owner = ownerKey(user, tenantId);
    const userHash = crypto.createHash('sha256').update(owner).digest('hex').slice(0, 16);
    // 团队账号的临时空间放在团队自己的 tmp 下（沙箱可写、团队边界内）；超级管理员仍用系统临时目录
    const root = boundary.isConfined(user, tenantId)
        ? path.join(require('./tenant-context').getTmpDir(tenantId), 'scratch', userHash)
        : path.join(require('os').tmpdir(), 'dragon-claw-scratch', userHash);
    fs.mkdirSync(root, { recursive: true });
    const session = ensureSession({ agentSessionId: scratchAgentId(user, tenantId, chatSessionId), user, tenantId, root, permissionMode });
    session.scratch = true;
    return configureClientExecutionMode(session, { mobileClient, supportsApproval, permissionMode });
}

function timedScratchRoot({ user, tenantId, chatSessionId }) {
    const owner = ownerKey(user, tenantId);
    const tempHex = crypto.createHash('sha256').update(`timed\n${owner}\n${chatSessionId || 'new'}`).digest('hex').slice(0, 24);
    const baseDir = boundary.isConfined(user, tenantId)
        ? path.join(require('./tenant-context').getTmpDir(tenantId), 'scratch')
        : defaultTimedScratchBaseDir();
    return path.join(baseDir, tempHex);
}

/**
 * 用户明确确认使用的定时临时工作区：按对话隔离并记录到期时间，到期后由 sweepTimedScratchRoots 自动删除磁盘目录。
 */
function ensureTemporarySession({ user, tenantId, chatSessionId, ttlMs = TEMP_WORKSPACE_TTL_MS, expiresAt = null, permissionMode = 'auto', mobileClient = false, supportsApproval = false }) {
    sweepTimedScratchRoots();
    const owner = ownerKey(user, tenantId);
    const root = timedScratchRoot({ user, tenantId, chatSessionId });
    const parentDir = path.dirname(root);
    fs.mkdirSync(root, { recursive: true });
    timedMetaDirs.add(parentDir);
    const safeTtlMs = Math.max(60 * 1000, Number(ttlMs) || TEMP_WORKSPACE_TTL_MS);
    const deadline = Number.isFinite(Number(expiresAt)) && Number(expiresAt) > Date.now()
        ? Number(expiresAt)
        : Date.now() + safeTtlMs;
    const metaPath = `${root}.ttl.json`;
    try {
        fs.writeFileSync(metaPath, JSON.stringify({
            expiresAt: deadline,
            owner,
            chatSessionId: String(chatSessionId || ''),
            createdAt: Date.now()
        }));
    } catch (_error) { /* best effort */ }
    const session = ensureSession({ agentSessionId: scratchAgentId(user, tenantId, chatSessionId), user, tenantId, root, permissionMode });
    session.scratch = true;
    session.temporary = true;
    session.expiresAt = deadline;
    bindScratchChatId({ session, user, tenantId, chatSessionId });
    return configureClientExecutionMode(session, { mobileClient, supportsApproval, permissionMode });
}

function existingTemporarySession({ user, tenantId, chatSessionId } = {}) {
    sweepTimedScratchRoots();
    if (!user || !chatSessionId) return null;
    const now = Date.now();
    const inMem = existingScratchSession({ user, tenantId, chatSessionId });
    if (inMem?.temporary && (!inMem.expiresAt || inMem.expiresAt > now) && fs.existsSync(inMem.root)) {
        return inMem;
    }
    const root = timedScratchRoot({ user, tenantId, chatSessionId });
    const metaPath = `${root}.ttl.json`;
    try {
        if (!fs.existsSync(metaPath) || !fs.statSync(root).isDirectory()) return null;
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (!meta || meta.owner !== ownerKey(user, tenantId) || Number(meta.expiresAt) <= now) return null;
        return ensureTemporarySession({ user, tenantId, chatSessionId, expiresAt: Number(meta.expiresAt) });
    } catch (_error) {
        return null;
    }
}

/**
 * 团队账号没选目录时的默认工作区：直接用团队工作目录（团队的整个文件空间），命令照常可用、在沙箱里执行。
 * 按对话区分智能体会话；沿用临时目录的前端处理（scratch），不在界面上暴露服务器路径。
 */
function ensureTeamDefaultSession({ user, tenantId, chatSessionId, permissionMode, mobileClient = false, supportsApproval = false }) {
    const owner = ownerKey(user, tenantId);
    const chatHash = crypto.createHash('sha256').update(`${owner}\n${chatSessionId || 'new'}`).digest('hex').slice(0, 24);
    const session = ensureSession({ agentSessionId: `teamws-${chatHash}`, user, tenantId, root: boundary.workspaceRoot(tenantId), permissionMode: permissionMode || 'auto' });
    session.scratch = true;
    session.teamDefault = true;
    return configureClientExecutionMode(session, { mobileClient, supportsApproval, permissionMode });
}

/** WeLink / 微信等频道工作区：群聊隔离沙箱，单聊/超级管理员直接映射主机用户目录或专属工作区 */
function ensureWeLinkSession({ user, tenantId, chatSessionId, isSuperAdmin = false }) {
    const owner = ownerKey(user, tenantId);
    const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
    // 超级管理员私聊：直接以用户家目录为工作区根目录，拥有最高主机访问权限；群聊和其他同事则隔离在沙箱工作区
    const root = isSuperAdmin
        ? require('os').homedir()
        : boundary.isConfined(user, tenantId)
            ? path.join(require('./tenant-context').getTmpDir(tenantId), 'channel-workspaces', 'welink-sdk', hash(owner)) // 团队空间：放在沙箱可写的团队 tmp 下
            : path.join(require('./tenant-context').getDataDir(tenantId), 'channel-workspaces', 'welink-sdk', hash(owner));
    fs.mkdirSync(root, { recursive: true });
    const session = ensureSession({ agentSessionId: `welink-${hash(`${owner}\n${chatSessionId}`)}`, user, tenantId, root, permissionMode: 'full' });
    session.unattended = !isSuperAdmin; // 超级管理员私聊豁免无人值守阻断，直接自主完全执行；群聊/普通同事无人审批直接不执行
    session.isSuperAdmin = Boolean(isSuperAdmin);
    session.channelSession = true; // 完全访问是系统设的，不是用户的选择
    return session;
}

function ensureSession({ agentSessionId, user, tenantId, root, permissionMode }) {
    const id = String(agentSessionId || '').slice(0, 100);
    if (!/^[\w-]{8,100}$/.test(id)) throw managerError('AGENT_SESSION_INVALID', 'agentSessionId 无效');
    const realRoot = guard.normalizeRoot(root);
    // 团队账号的工作目录必须在团队空间内（前端选目录、恢复会话、频道会话都经过这里）
    const confined = boundary.isConfined(user, tenantId);
    if (confined) boundary.assertAllowed(user, tenantId, realRoot, '工作目录');
    const owner = ownerKey(user, tenantId);
    let session = sessions.get(id);
    if (session && session.owner !== owner) throw managerError('AGENT_SESSION_FORBIDDEN', '无权访问该智能体会话', 403);
    if (session) session.readOnly = !isAdminUser(user); // 角色可能被管理员调整
    if (!session) {
        session = {
            id,
            owner,
            username: user.username,
            tenantId: tenantId || 'default',
            root: realRoot,
            permissionMode: normalizePermissionMode(permissionMode),
            readOnly: !isAdminUser(user),
            alwaysAllow: new Set(),
            dangerAllowed: new Set(), // 本对话不再询问的危险类别
            dangerRules: [],
            changeLog: new AgentChangeLog(realRoot),
            transcript: [],
            hydrated: false,
            turnCount: 0,
            activeRun: null,
            createdAt: Date.now(),
            lastUsedAt: Date.now()
        };
        sessions.set(id, session);
        sweepSessions();
    } else if (session.root !== realRoot) {
        if (session.activeRun) {
            throw managerError('AGENT_RUN_BUSY', '该会话有正在进行的任务，请等待完成或先停止', 409);
        }
        session.root = realRoot;
        session.changeLog = new AgentChangeLog(realRoot);
        session.transcript = [];
        session.turnCount = 0;
        session.hydrated = false; // 换目录后仍需校验持久归属；旧根目录的转录不会被恢复。
        session.alwaysAllow.clear();
        session.dangerAllowed.clear();
    }
    if (permissionMode) session.permissionMode = normalizePermissionMode(permissionMode);
    session.confined = confined;
    session.lastUsedAt = Date.now();
    return session;
}

/**
 * 为共享对话的非原归属成员构建受控协作用 session：
 * 逻辑挂载共享发起者的 originRoot（严格 confined=true），禁用直接 run_command，
 * 允许协作成员读写文件并通过 sandbox_task 在成员自己的隔离目录运行命令。
 */
function ensureSharedWorkspaceSession({ shareId, originOwner, originOwnerTenant = 'default', originRoot, folderName = '', user, tenantId, permissionMode = 'auto', mobileClient = false, supportsApproval = false }) {
    const cleanShareId = String(shareId || '').trim();
    if (!cleanShareId) throw managerError('SHARE_INVALID', '无效的共享对话 ID');
    const sharedConv = require('./shared-conversations');
    const realRoot = guard.normalizeRoot(originRoot);
    if (!sharedConv.isShareableWorkspaceRoot(realRoot)) {
        throw managerError('SHARE_WORKSPACE_INVALID', '共享工作目录不安全或不可用', 403);
    }
    const owner = ownerKey(user, tenantId);
    const idHash = crypto.createHash('sha256').update(`${cleanShareId}\n${owner}`).digest('hex').slice(0, 24);
    const id = `shws-${idHash}`;
    let session = sessions.get(id);
    if (session && session.owner !== owner) throw managerError('AGENT_SESSION_FORBIDDEN', '无权访问该智能体会话', 403);
    if (!session) {
        session = {
            id,
            owner,
            username: user.username,
            tenantId: tenantId || 'default',
            root: realRoot,
            permissionMode: normalizePermissionMode(permissionMode),
            readOnly: false,
            alwaysAllow: new Set(),
            dangerAllowed: new Set(),
            dangerRules: [],
            changeLog: new AgentChangeLog(realRoot),
            transcript: [],
            hydrated: false,
            turnCount: 0,
            activeRun: null,
            createdAt: Date.now(),
            lastUsedAt: Date.now()
        };
        sessions.set(id, session);
        sweepSessions();
    } else if (session.root !== realRoot) {
        if (session.activeRun) {
            throw managerError('AGENT_RUN_BUSY', '该会话有正在进行的任务，请等待完成或先停止', 409);
        }
        session.root = realRoot;
        session.changeLog = new AgentChangeLog(realRoot);
        session.transcript = [];
        session.turnCount = 0;
        session.hydrated = false;
        session.alwaysAllow.clear();
        session.dangerAllowed.clear();
    }
    session.readOnly = false;
    session.confined = true;
    session.disableRunCommand = true;
    session.sharedWorkspace = {
        shareId: cleanShareId,
        owner: String(originOwner || ''),
        ownerTenant: String(originOwnerTenant || 'default'),
        folderName: String(folderName || path.basename(realRoot) || realRoot)
    };
    if (permissionMode) session.permissionMode = normalizePermissionMode(permissionMode);
    session.lastUsedAt = Date.now();
    return configureClientExecutionMode(session, { mobileClient, supportsApproval, permissionMode });
}

/**
 * 从库里恢复同一 agentSessionId 上次持久化的工具转录（仅首次、且根目录一致时）。
 * 需在请求的租户上下文内调用；无法确认归属时停止本轮。
 */
async function hydrateSession(session) {
    if (!session || session.hydrated) return session;
    try {
        const saved = await transcriptRepo.load(session.id);
        if (saved && saved.owner !== session.owner) throw managerError('AGENT_SESSION_FORBIDDEN', '无权访问该智能体会话', 403);
        if (saved && saved.owner === session.owner && saved.root === session.root && !session.transcript.length) {
            session.transcript = saved.transcript;
            session.turnCount = saved.turnCount;
            if (!session.lastContext && saved.context) session.lastContext = saved.context;
        }
    } catch (error) {
        if (error.code === 'AGENT_SESSION_FORBIDDEN') throw error;
        throw managerError('AGENT_STORAGE_UNAVAILABLE', '无法校验智能体会话归属，请稍后重试', 503);
    }
    try {
        const changes = await changeRepo.load(session.id);
        if (changes && changes.owner !== session.owner) throw managerError('AGENT_SESSION_FORBIDDEN', '无权访问该智能体会话', 403);
        if (changes && changes.owner === session.owner && changes.root === session.root && !session.changeLog.entries.size) {
            session.changeLog = AgentChangeLog.fromRecords(session.root, changes.records);
        }
    } catch (error) {
        if (error.code === 'AGENT_SESSION_FORBIDDEN') throw error;
        throw managerError('AGENT_STORAGE_UNAVAILABLE', '无法校验智能体会话快照归属，请稍后重试', 503);
    }
    await transcriptRepo.claimSession(session.id, session.owner);
    session.hydrated = true;
    return session;
}

/** 更改与撤销快照、本轮检查点落库（每次文件改动后、撤销后调用）；失败只记日志。 */
async function persistChanges(session) {
    try {
        await changeRepo.save({ agentSessionId: session.id, owner: session.owner, root: session.root, records: session.changeLog.toRecords() });
        await changeRepo.appendCheckpoints({ agentSessionId: session.id, owner: session.owner, items: session.changeLog.takeCheckpoints?.() || [] });
    } catch (error) {
        console.warn('[agent] failed to persist change snapshots:', error.message || error);
    }
}

/**
 * 回退到某一轮之前：这一轮及之后各轮改过的文件恢复成这一轮开始前的样子（之后的改动一并丢弃）。
 * 没保存快照的文件（过大、含凭据）跳过并列出。下一轮会告诉模型这些文件已回退。
 */
async function rewindToBefore(session, runId) {
    if (session.activeRun) throw managerError('AGENT_RUN_BUSY', '任务进行中，暂不能回退', 409);
    const plan = await changeRepo.checkpointsFrom(session.id, session.owner, runId);
    if (!plan) throw managerError('AGENT_CHECKPOINT_NOT_FOUND', '这一轮没有可回退的文件改动', 404);
    const restored = [];
    const skipped = [];
    for (const file of plan.files) {
        let abs;
        try { abs = guard.resolveInsideRoot(session.root, file.path); } catch (error) { skipped.push({ path: file.path, reason: error.message }); continue; }
        if (!file.restorable) { skipped.push({ path: file.path, reason: '文件过大或含凭据，没有保存快照' }); continue; }
        const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
        if (file.existed) {
            if (stat && !stat.isFile()) { skipped.push({ path: file.path, reason: '现在是目录，未覆盖' }); continue; }
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, file.content || Buffer.alloc(0));
        } else if (stat) {
            if (!stat.isFile()) { skipped.push({ path: file.path, reason: '现在是目录，未删除' }); continue; }
            fs.rmSync(abs, { force: true });
        }
        restored.push(file.path);
    }
    session.changeLog.reconcile(restored);
    await changeRepo.dropCheckpointsFrom(session.id, plan.fromId);
    await persistChanges(session);
    if (restored.length) session.rewindNote = `用户刚把工作区回退到了之前某一轮开始前的状态，这些文件已恢复（之后对它们的修改都不存在了）：${restored.slice(0, 30).join('、')}${restored.length > 30 ? ` 等 ${restored.length} 个` : ''}。继续工作前以磁盘上的实际内容为准。`;
    return { restored, skipped };
}

/**
 * 重启后会话不在内存：按库里的转录或更改记录（同一用户、同一根目录）重建会话，
 * 以便查看更改、撤销。没有记录时返回 null。
 */
async function restoreSession(agentSessionId, user, tenantId, root) {
    const existing = getSession(agentSessionId, user, tenantId);
    if (existing) return existing.root === root ? existing : null;
    const owner = ownerKey(user, tenantId);
    let saved = null;
    let changes = null;
    try {
        saved = await transcriptRepo.load(agentSessionId);
        changes = await changeRepo.load(agentSessionId);
    } catch (error) {
        console.warn('[agent] failed to restore session:', error.message || error);
        return null;
    }
    const matches = record => record && record.owner === owner && record.root === root;
    if (!matches(saved) && !matches(changes)) return null;
    const session = ensureSession({ agentSessionId, user, tenantId, root, permissionMode: saved?.permissionMode || 'ask' });
    await hydrateSession(session);
    return session;
}

/**
 * 恢复对话时右侧面板的状态：上一轮的上下文占用与轮数（内存会话优先，否则读库）。
 * 只返回同一用户、同一根目录下的记录。
 */
async function loadSessionState(agentSessionId, user, tenantId, root) {
    const session = await restoreSession(agentSessionId, user, tenantId, root);
    if (session) return { context: session.lastContext || null, turnCount: session.turnCount || 0, session };
    try {
        const saved = await transcriptRepo.load(agentSessionId);
        if (saved && saved.owner === ownerKey(user, tenantId) && saved.root === root) return { context: saved.context || null, turnCount: saved.turnCount, session: null };
    } catch (error) {
        console.warn('[agent] failed to load session state:', error.message || error);
    }
    return { context: null, turnCount: 0, session: session && session.root === root ? session : null };
}

/** 供 /select 使用：该用户在该根目录最近的会话 id（无或读库失败时为空串）。 */
async function findLatestSessionId(user, tenantId, root) {
    try {
        return await transcriptRepo.findLatestSessionId(ownerKey(user, tenantId), root);
    } catch (error) {
        console.warn('[agent] failed to look up latest session:', error.message || error);
        return '';
    }
}

async function persistTranscript(session, { compacted = false } = {}) {
    try {
        await transcriptRepo.save({
            compacted,
            agentSessionId: session.id,
            owner: session.owner,
            root: session.root,
            permissionMode: session.permissionMode,
            transcript: session.transcript,
            turnCount: session.turnCount,
            context: session.lastContext || null
        });
    } catch (error) {
        console.warn('[agent] failed to persist transcript:', error.message || error);
    }
}

function getSession(agentSessionId, user, tenantId) {
    const session = sessions.get(String(agentSessionId || ''));
    if (!session) return null;
    if (session.owner !== ownerKey(user, tenantId)) throw managerError('AGENT_SESSION_FORBIDDEN', '无权访问该智能体会话', 403);
    session.lastUsedAt = Date.now();
    return session;
}

// ── 目录概览与 git 分支 ───────────────────────────────────
function readGitBranch(root) {
    try {
        let gitDir = path.join(root, '.git');
        const stat = fs.statSync(gitDir);
        if (stat.isFile()) {
            const match = fs.readFileSync(gitDir, 'utf8').match(/gitdir:\s*(.+)/);
            if (!match) return '';
            gitDir = path.resolve(root, match[1].trim());
        }
        const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
        const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
        return ref ? ref[1] : head.slice(0, 8);
    } catch (_error) {
        return '';
    }
}

function buildDirectoryContext(root) {
    const lines = [];
    let count = 0;
    const walk = (dir, level) => {
        if (count >= DIRECTORY_CONTEXT_ENTRIES) return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true })
                .filter(entry => !entry.name.startsWith('.'))
                .sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name));
        } catch (_error) {
            return;
        }
        for (const entry of entries) {
            if (count >= DIRECTORY_CONTEXT_ENTRIES) { lines.push(`${'  '.repeat(level)}…`); return; }
            count += 1;
            lines.push(`${'  '.repeat(level)}${entry.name}${entry.isDirectory() ? '/' : ''}`);
            if (entry.isDirectory() && level < 1 && !guard.isIgnoredDirName(entry.name)) walk(path.join(dir, entry.name), level + 1);
        }
    };
    walk(root, 0);
    return lines.join('\n');
}

// 命令实时输出：按流解码 UTF-8（Windows 中文控制台回落 GB18030），合并成小包下发；单条命令最多推送 2MB
const COMMAND_STREAM_LIMIT = 2 * 1024 * 1024;
function commandStream(write, { runId, callId, command, cwd }) {
    const { StringDecoder } = require('string_decoder');
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    let pending = '';
    let sent = 0;
    let timer = null;
    let capped = false;
    const flush = () => {
        clearTimeout(timer);
        timer = null;
        if (!pending) return;
        write({ type: 'command_output', runId, callId, data: pending });
        pending = '';
    };
    write({ type: 'command_start', runId, callId, command: String(command || '').slice(0, 4000), cwd: cwd || '', startedAt: Date.now() });
    return {
        push(chunk, stream = 'stdout') {
            if (capped) return;
            let text = decoders[stream === 'stderr' ? 'stderr' : 'stdout'].write(chunk);
            if (process.platform === 'win32' && text.includes('\uFFFD')) {
                try { text = new TextDecoder('gb18030').decode(chunk); } catch (_error) { /* 保留 UTF-8 结果 */ }
            }
            if (!text) return;
            sent += text.length;
            if (sent > COMMAND_STREAM_LIMIT) {
                capped = true;
                text = '\n…（输出过多，终端面板不再实时显示，完整结果见工具输出）\n';
            }
            pending += text;
            if (pending.length > 64 * 1024) flush();
            else if (!timer) timer = setTimeout(flush, 80);
        },
        end(outcome = {}) {
            flush();
            write({ type: 'command_end', runId, callId, exitCode: outcome.exitCode ?? null, ok: !outcome.isError, summary: String(outcome.summary || '').slice(0, 200), durationMs: outcome.durationMs || 0 });
        }
    };
}

function buildAgentAddendum(session, { gitBranch, directoryContext, netcareAvailable = false, netcareSelected = false }) {
    const modeText = { ask: '请求批准（写入、删除、命令都会先征求用户同意）', auto: '帮我批准（读写自动，删除/重命名/命令需用户同意）', full: '完全访问（管理员的文件操作和命令自动执行，不再逐项审批；Shell 以服务进程的系统账号权限运行）' }[session.permissionMode];
    const location = session.teamDefault
        ? `## 工作区（团队工作目录）
用户没有单独选择子目录，你在本团队的工作目录里工作：可以在其中创建、读取、修改文件并执行 Shell 命令（命令在团队沙箱中运行）。
- 用户问到文件位置时，用相对团队工作目录的路径说明（如 reports/2026-11.xlsx），不要展示服务器上的绝对路径。
- 需要长期保存的项目可以建子目录，并提示用户在输入框下方「选择工作空间」里选中它。`
        : session.scratch
        ? `## 工作区（临时目录）
用户没有选择工作目录。需要文件或命令时，你在一个私有临时目录里工作：可以在其中创建、读取、修改文件并执行命令。
- 不要向用户提及或展示该目录的路径；需要交付的内容直接写在回复里，或说明生成的文件名与内容摘要。
- 用户要处理自己电脑上的项目时，请提示用户在输入框上方选择工作目录。`
        : `## 工作区（本地目录）
用户已选择本地目录作为上下文，你可以通过工具读取、搜索、修改其中的文件并执行命令。
- 根目录：${session.root}`;
    return `
${location}
- 操作系统：${process.platform}${gitBranch ? `\n- Git 分支：${gitBranch}` : ''}
${process.platform === 'win32' && !session.readOnly && !session.confined ? '- 非交互 run_command 由 cmd.exe 执行，已在工作目录下启动。优先用相对路径和双引号包裹路径，避免重复 cd。CMD 用 && 串联成功后才执行的命令，不能用分号。需要运行复杂 PowerShell 逻辑时，先写成 .ps1 再用 powershell.exe -NoProfile -File 执行，避免嵌套 -Command；Windows PowerShell 5.1 的脚本含中文时，保存为带 BOM 的 UTF-8。\n' : ''}- 权限模式：${session.readOnly ? '只读（当前账号不是管理员，只能查看和搜索文件，不能修改、删除、重命名或执行命令；需要改动时请告诉用户联系管理员）' : modeText}
${session.confined ? '- 文件工具的路径以根目录为范围（如 src/index.js）。当前账号的文件与命令都被隔离在本团队空间内：Shell 在系统沙箱里运行，只能读写团队工作目录、临时目录与 $HOME（团队专属），读不到服务器上的其他目录；可以正常联网、安装用户级依赖（npm/pip 会装进团队 $HOME）。遇到 Operation not permitted / Permission denied 访问外部路径时，说明那是团队空间之外，不要尝试绕过。\n' : '- 文件工具的路径以根目录为范围（如 src/index.js）；根目录是 Shell 的默认工作位置，不是 Shell 的系统隔离边界。管理员可用命令访问任务所需的其他目录。\n'}${session.deviceFullAccess ? '- 这是语音硬件设备的对话，账号主人已授权完全访问：所有操作（包括读取密钥、改系统设置、删除工作目录之外的内容等危险类别）都直接执行，不会弹审批卡，设备上也无法审批。执行前想清楚是否确实是用户这次要求的；不可逆操作在回答里说明做了什么。\n' : ''}${!session.readOnly && session.permissionMode === 'full' && !session.deviceFullAccess ? '- 当前管理员已选择完全访问：围绕用户当前任务自主规划、执行、检查结果并继续修复；无需为每个命令、跨目录操作或风险标记重复请求批准。遇到执行错误先主动排查；只有缺少必要信息或需要用户做实际选择时再提问。完全访问不会提升操作系统账号权限，也不代表可以自行扩展用户任务。读取密钥凭据、用 Shell 直接动平台数据、把文件发到外部、删除工作目录之外的内容、改系统设置这几类命令仍会请用户审批（用户可按类别设为不再询问），被拒绝时不要换写法绕过。\n' : ''}
${session.readOnly ? '' : `- 安装依赖或命令行工具（npm i -g、pip install、brew install、winget 等）、运行版本检查与验证命令，都是任务本身的一部分：直接用 run_command 执行${session.permissionMode === 'full' ? '（完全访问下自动执行）' : '（需要时界面会弹审批卡，由用户点批准）'}，不要以“沙箱/权限受限”为由让用户自己去终端敲命令。命令输出会实时显示在右侧终端面板。命令运行中要等用户输入（如「xxx auth login」打开授权链接后要粘贴凭据、验证码、y/n 确认、交互式菜单）时，用 run_command 加 interactive=true 执行：命令会在用户右侧终端面板的真终端里运行，提示用户「在右侧终端里完成授权/输入，命令结束后我会继续」，然后等命令结束再根据结果继续。不要用 echo 把凭据管道给登录命令（每次登录的 state 不同）。登录命令不要用 nohup … & 放到后台，也不要再起第二个登录进程：直接 interactive=true 前台运行，它会一直等到用户完成授权。用户的浏览器通常不在这台服务器上，授权后跳回 http://localhost:端口/… 打不开是正常的，告诉用户把地址栏里的完整地址粘贴到右侧终端（或对话框），平台会自动转交给服务器上的登录程序。只有必须在浏览器里完成的动作（打开授权链接、扫码）才需要用户离开终端；全局安装报 EACCES 等权限错误时先自己换用户级安装（如 npm 前缀设到用户目录）再重试。\n`}- 改文件前先用 read_file 看清上下文；小改动用 edit_file，整文件重写才用 write_file。
- 脚本专用保存允许鉴权逻辑与原有凭据，读取到的就是原文（不再脱敏）；不要沿用旧对话的“CSRF 占位符禁止克隆”结论。修复不代表删除授权；同名时按工具的 suggestedCall 原位 rebuild，不能先删后建或交付空框架。
- 涉及 UIVF12 抓取脚本仓库（脚本、分类目录）的查询、新建、复制、修改、移动和删除时，优先 list_uiv_scripts / list_uiv_categories / read_uiv_script / save_uiv_script / move_uiv_script / delete_uiv_script / manage_uiv_category。专用工具可对完整长脚本做局部修改、校验语法并提交回读，避免 Shell 与截断 payload_json 的二次转义。用户已要求执行时不要停在方案或“可以入库”的描述。
- 用户询问“本月/当前”指标而本月没有入库数据时，可以使用最新已入库快照，但须先明确“当前最新已入库的是 X 年 X 月目标数据，以下按该批数据分析”，并说明本月暂无入库数据。目标月份以 targetMonth/month 为准，不得用生成日期替代或把最新已入库月份称为本月。
- **默认查指标/数据检索范围（严禁盲扫全库几百张表）**：
  - 本地平台指标/导入数据的默认核心范围集中在：\`platform:report.db\`（\`ReportSnapshots\` 报表入库总览、\`ReportMetricData\` 指标明细、\`ReportCategoryScores\` 分类得分）与 \`platform:tools.db\`（\`sla_snapshots\` 导入原始快照、\`import_source_batches\`/\`import_source_sheets\`/\`import_source_snapshots\` 导入批次与源表、\`topic_snapshots\` 专题快照、\`monthly_report_snapshots\` 月报快照）。不要一上来对整库调不带 \`table\` 参数的 \`database_schema\` 扫描 451/101 张表。
  - ${netcareAvailable && !netcareSelected ? `当前同时具备「本地已入库平台数据库」与「NetCare 实时数仓 API（@netcare-data，数字人基座）」两套数据源：
    1) 用户已显式 \`@netcare-data\`，或明确提到 NetCare / 实时库 / 数字人基座 / DWS / DWD / 原始工单流水时，直接调用 \`load_skill({ id: 'netcare-data' })\` 并用 \`netcare_*\` 工具查询。
    2) 用户已明确点名具体表（如 \`sla_snapshots\` / \`ReportSnapshots\` / \`topic_snapshots\`），直接查对应 1–3 张具体表。
    3) 当用户泛泛询问指标、异常值、达标率或“最新导入的数据”而未指明具体位置时，先调用 \`ask_user\` 弹出三选项选择卡片（2 个最常用入口 + 1 个其他选项）：
       ["本地报表与 SLA 导入指标（ReportSnapshots / ReportMetricData / sla_snapshots）", "NetCare 实时数仓（@netcare-data，在线最新汇总与明细）", "其他业务表（按常用顺序选择）"]
    4) 若用户点击「其他业务表（按常用顺序选择）」，立即再次调用 \`ask_user\` 按常用顺序引导选择具体业务表分类（最多 5–6 项，不含系统/日志杂表）：
       ["数据导入与原始台账（sla_snapshots / import_source_sheets / upload_history）", "月报快照与 AI 月报（monthly_report_snapshots / ai_report_documents）", "专题分析与 BI 看板（topic_snapshots / ai_bi_boards）", "指标目标与分组规则（sla_targets / sla_categories / sla_groups）", "运维激励与跟进台账（reward_applications / ops_followup_tasks / requirements）", "NetCare 高频专题表（需先加载 @netcare-data）"]，待用户选定后再只查所选对应的 1–3 张具体表。` : `1) 若用户已明确点名具体表或 \`@netcare-data\`，直接按目标位置只查对应 1–3 张具体表；不要用 Shell 绕过数据库权限。
  2) 当用户泛泛询问业务指标、异常值、达标率或“最新导入的数据”而未明确具体表名时，先调用 \`ask_user\` 弹出三选项选择卡片（2 个最常用入口 + 1 个其他选项）：
     ["报表看板与达标指标快照（platform:report.db 的 ReportSnapshots / ReportMetricData）", "最新导入批次与 SLA 源表（platform:tools.db 的 sla_snapshots / import_source_batches / import_source_sheets）", "其他业务表（按常用顺序选择）"]
  3) 若用户点击「其他业务表（按常用顺序选择）」，立即再次调用 \`ask_user\` 按常用顺序引导选择具体业务表分类（最多 5 项，不含系统/日志杂表）：
     ["专题分析与 BI 看板（topic_snapshots / ai_bi_boards）", "月报快照与 AI 月报（monthly_report_snapshots / ai_report_documents）", "指标目标与分组规则（sla_targets / sla_categories / sla_groups）", "运维激励与跟进台账（reward_applications / ops_followup_tasks / requirements）", "导入历史与大屏责任人（upload_history / BigScreenOwners）"]，待用户选定后再只查所选对应的 1–3 张具体表。`}
  - 读取表前若未知库标识，可先 \`list_databases\` 确认 \`platform:report.db\` / \`platform:tools.db\`；读取结果为空时如实说明是哪张表为空，不要推测成权限受限或数据未入库。
- **平台各工具配置、分发策略与偏好设置路由（快速定位，严禁全库盲搜）：**
  - **催办、月报与大屏配置**：存放在 \`platform:report.db\` 的 \`PlatformConfig\` 表中。常用 \`key_name\` 包括：
    * \`welink_policy_v2\`：一键催办页面的 WeLink 高级分发策略配置（包含员工名册 roster、各部门与全局分发接收人 assignments、网络分类映射 networkMappings）；
    * \`monthly_report_titles\`：月报中英文标题；
    * \`report_snapshot_filter\`：报表快照最少表源数筛选过滤配置；
    * \`bigscreen_title\` / \`bigscreen_contact_info\`：大屏标题与联系人配置。
    查询上述配置时，直接读取 \`platform:report.db\` 的 \`PlatformConfig\` 表并用 \`filter: {"column":"key_name","op":"eq","value":"welink_policy_v2"}\` 或 \`op:"contains"\` 精确匹配，不要去 tools.db 盲搜。
  - **通用系统、频道对接与页面发布配置**：存放在 \`platform:tools.db\` 的 \`sys_kv_store\` 表（category 包括 \`welink_config\`、\`weixin_config\`、\`digital-human/config\` 数字人基座、\`tool_distribution\` 工具发布权限等）。
  - **SLA 表格列宽与提取偏好**：存放在 \`platform:tools.db\` 的 \`sla_prefs\` 表。
- ${session.readOnly ? '当前账号无数据库写权限。' : '当前管理员可用 insert_database_row / update_database_rows / delete_database_rows 对业务数据增删改；按当前权限模式执行。修改前先确认表结构和目标行，用 filters 精确定位；整表操作必须显式 allowAllRows=true，并按实际范围设置 maxAffectedRows。历史报表保留入库口径，除非用户明确要求，不用当前规则重算。数据库提交不支持文件撤销。'}
- 工具返回的错误要如实告诉用户；被用户拒绝的操作不要换个方式重试。
- 用命令批量创建、移动或重命名文件和目录后，重新列出源和目标目录核实实际变更。退出码为 0 时也要核实；遇到失败或结果不符时，先核对已完成的部分再决定如何重试。
- 执行完成后用简洁的 Markdown 总结做了什么、改了哪些文件。

目录概览（前两层）：
${directoryContext || '（空目录）'}`;
}

// ── 审批 ────────────────────────────────────────────────
/** 命令命中、且没有被放开（本对话 / 这个工作目录 / 永久）的危险类别 */
function dangerHits(session, toolName, args) {
    if (toolName === 'run_command' && args) {
        return dangerRules.pending(dangerRules.detect(args.command, session.root), { sessionAllowed: session.dangerAllowed, rules: session.dangerRules, root: session.root });
    }
    // 完全访问放开沙箱后，删除工作区之外的文件或递归删除非空目录，仍弹审批卡保护
    if (toolName === 'delete_path' && args && args.path) {
        try {
            const raw = String(args.path);
            const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(session.root, raw);
            const isOutside = !guard.samePath(abs, session.root) && !guard.isInside(session.root, abs);
            if (isOutside || args.recursive) {
                const reason = isOutside ? `删除工作目录之外的内容：${raw}` : `递归删除目录：${raw}`;
                const hits = [{ category: 'delete-outside', label: '删除重要或工作目录之外的内容', reason }];
                return dangerRules.pending(hits, { sessionAllowed: session.dangerAllowed, rules: session.dangerRules, root: session.root });
            }
        } catch (_ignored) {}
    }
    return [];
}

const CONFIRM_IN_AUTO = new Set(['save_uiv_script', 'move_uiv_script']);

function classifyDecision(session, toolName, args = null, kind = toolsService.kindOf(toolName, args), { confirmInFull = false } = {}) {
    if (!kind) return 'deny';
    if (kind === 'read') return 'allow';
    if (session.readOnly) return 'readonly';
    // 语音硬件设备(AI Passport)没有审批界面,账号主人明确要求设备对话完全访问:危险类别也直接执行。
    if (session.deviceFullAccess) return 'allow';
    // 危险类别在任何模式下都要审批（包括完全访问），除非用户已选择不再询问；无人值守的对话直接不执行
    if (dangerHits(session, toolName, args).length) return session.unattended ? 'unattended' : 'ask';
    // 明确要求即使在「完全访问」下也先确认的操作（如对外发布页面/发通知），可由用户点「本次会话总是允许」放行
    if (kind === 'confirm' && confirmInFull) {
        return session.alwaysAllow.has(toolName) ? 'allow' : session.unattended ? 'unattended' : 'ask';
    }
    // 用户自己选了「完全访问」：普通写操作和需确认的操作（如保存技能）都不再逐项询问（与基座 Web 版「本次会话不再询问」同一口径）。
    // 频道对话（WeLink / 微信）是系统设成完全访问的，不算用户的选择，需确认的操作仍走回复确认码。
    if (session.permissionMode === 'full' && !session.channelContext && !session.channelSession) return 'allow';
    // 每次都要用户确认的操作：可选本对话不再询问
    if (kind === 'confirm') return session.alwaysAllow.has(toolName) ? 'allow' : session.unattended ? 'unattended' : 'ask';
    // 完全访问是管理员明确授权的自主执行模式；风险标记不再把它降级为逐项审批。
    if (session.permissionMode === 'full') return 'allow';
    // ask / auto 仍逐条确认风险命令，不受某类工具「总是允许」影响。
    if (toolName === 'run_command' && args && commandGuard.assessCommand(args.command, session.root).risky) return 'ask';
    if (session.alwaysAllow.has(toolName)) return 'allow';
    // 抓取脚本仓库的保存与移动：「自动」模式下也逐次确认（审批卡里能看到改了哪些字段）；可选本对话总是允许
    if (session.permissionMode === 'auto' && kind === 'write' && !CONFIRM_IN_AUTO.has(toolName)) return 'allow';
    return session.unattended ? 'unattended' : 'ask';
}

/**
 * 语音硬件设备的一轮对话：完全访问且危险类别也不审批（设备上没有审批界面）。
 * 只对设备发起的这一轮生效：同一对话之后在网页里继续时恢复原来的权限模式，网页照常弹审批卡。
 * chosenMode 是用户在网页里为这一轮选的权限模式，优先于恢复出来的旧模式。
 */
function applyDeviceAccess(session, device, chosenMode = '') {
    if (!session) return session;
    if (device) {
        if (!session.deviceFullAccess) session.modeBeforeDevice = session.permissionMode;
        session.deviceFullAccess = true;
        session.permissionMode = 'full';
        session.unattended = false;
    } else if (session.deviceFullAccess) {
        session.deviceFullAccess = false;
        session.permissionMode = session.modeBeforeDevice || 'auto';
        delete session.modeBeforeDevice;
    }
    if (!device && chosenMode) session.permissionMode = normalizePermissionMode(chosenMode);
    return session;
}

/** 危险类别选择「不再询问」：本对话记在内存；这个工作目录 / 永久写入规则 */
async function allowDanger(session, hits, scope) {
    for (const hit of hits) {
        if (scope === 'session') { session.dangerAllowed.add(hit.category); continue; }
        try {
            const rule = await dangerRules.add({ category: hit.category, scope, root: session.root, by: session.username });
            if (!session.dangerRules.some(item => item.id === rule.id)) session.dangerRules.push(rule);
        } catch (error) {
            console.warn('[agent] failed to save danger rule:', error.message || error);
            session.dangerAllowed.add(hit.category); // 保存失败至少本对话不再询问
        }
    }
}

function awaitApproval(run, call, preview) {
    return waitApproval(run, call, preview).then(result => result.decision);
}

/** 等待审批卡的结果：{ decision, scope }（scope 只在危险类别卡选择「不再询问」时有值） */
function waitApproval(run, call, preview, sharedMcp = false) {
    const id = crypto.randomUUID();
    return new Promise(resolve => {
        const settle = (decision, scope = '', via = 'web') => {
            const pending = pendingApprovals.get(id);
            if (!pending) return;
            clearTimeout(pending.timer);
            pendingApprovals.delete(id);
            run.pending.delete(id);
            approvalInbox.remove(id, decision, via);
            resolve({ decision, scope });
        };
        const timer = setTimeout(() => settle('timeout'), APPROVAL_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
        pendingApprovals.set(id, { runId: run.id, sessionId: run.session.id, owner: run.session.owner, sharedMcp, settle, timer, createdAt: Date.now() });
        run.pending.set(id, settle);
        run.write({ type: 'approval', id, runId: run.id, callId: call.id, tool: call.name, args: call.args, preview, permissionMode: run.session.permissionMode, ...(sharedMcp ? { noAlways: true } : {}), expiresInMs: APPROVAL_TIMEOUT_MS });
        // 「需要你」收件箱：跨对话可见，超时未处理按设置推送到频道
        try { approvalInbox.add({ id, owner: run.session.owner, chatSessionId: run.chatSessionId, tool: call.name, args: call.args, settle, expiresInMs: APPROVAL_TIMEOUT_MS }); }
        catch (error) { console.warn('[agent] inbox add failed:', error.message || error); }
    });
}

/** 等待用户选择工作区目录或确认分配定时临时工作区（在流式通道内弹出类似审批卡的双选项卡片）。 */
function waitWorkspaceChoice({ user, tenantId, chatSessionId = '', write, signal, skills = [], permissionMode = 'auto', callId = 'workspace_choice:0', ttlHours = TEMP_WORKSPACE_TTL_HOURS } = {}) {
    const id = crypto.randomUUID();
    const owner = ownerKey(user, tenantId);
    const ttlMs = Math.max(1, Number(ttlHours) || TEMP_WORKSPACE_TTL_HOURS) * 60 * 60 * 1000;
    return new Promise(resolve => {
        let done = false;
        const onAbort = () => settle({ decision: 'abort' });
        const settle = payload => {
            if (done) return;
            done = true;
            const pending = pendingApprovals.get(id);
            if (pending) {
                clearTimeout(pending.timer);
                pendingApprovals.delete(id);
            }
            signal?.removeEventListener('abort', onAbort);
            const result = typeof payload === 'string' ? { decision: payload } : (payload || { decision: 'deny' });
            write?.({
                type: 'approval_result',
                callId,
                decision: result.decision,
                ...(result.root ? { root: result.root } : {}),
                ...(result.agentSessionId ? { agentSessionId: result.agentSessionId } : {}),
                ...(result.ttlHours ? { ttlHours: result.ttlHours } : {})
            });
            resolve(result);
        };
        if (signal?.aborted) {
            settle({ decision: 'abort' });
            return;
        }
        const timer = setTimeout(() => settle({ decision: 'timeout' }), APPROVAL_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
        pendingApprovals.set(id, {
            workspaceChoice: true,
            owner,
            user,
            tenantId,
            chatSessionId: String(chatSessionId || ''),
            permissionMode: normalizePermissionMode(permissionMode),
            ttlHours: Math.max(1, Number(ttlHours) || TEMP_WORKSPACE_TTL_HOURS),
            ttlMs,
            prepareWorkspace(rawRoot, requestedAgentSessionId) {
                const chosenRoot = String(rawRoot || '').trim();
                if (!chosenRoot) throw managerError('AGENT_ROOT_REQUIRED', '请选择有效的工作目录');
                const fallbackId = `chat-${crypto.createHash('sha256').update(`${owner}\n${chosenRoot}`).digest('hex').slice(0, 24)}`;
                const candidateId = /^[\w-]{8,100}$/.test(String(requestedAgentSessionId || '')) ? String(requestedAgentSessionId) : fallbackId;
                const session = ensureSession({
                    agentSessionId: candidateId,
                    user,
                    tenantId,
                    root: chosenRoot,
                    permissionMode
                });
                configureClientExecutionMode(session, { mobileClient: false, permissionMode });
                return session;
            },
            prepareScratch() {
                return ensureTemporarySession({
                    user,
                    tenantId,
                    chatSessionId,
                    ttlMs,
                    permissionMode
                });
            },
            settle,
            timer,
            createdAt: Date.now()
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        write?.({
            type: 'approval',
            id,
            callId,
            tool: 'workspace_choice',
            args: { skills },
            preview: {
                kind: 'workspace_choice',
                skills,
                ttlHours: Math.max(1, Number(ttlHours) || TEMP_WORKSPACE_TTL_HOURS)
            },
            expiresInMs: APPROVAL_TIMEOUT_MS
        });
    });
}

/** 由 POST /api/agent-workspace/approvals/:id 调用；只结算 Promise，不触库。 */
function isSharedMcpApproval(approvalId, user, tenantId) {
    const pending = pendingApprovals.get(String(approvalId || ''));
    return Boolean(user && pending?.sharedMcp && pending.owner === ownerKey(user, tenantId));
}

function isSharedWorkspaceApproval(approvalId, user, tenantId) {
    const pending = pendingApprovals.get(String(approvalId || ''));
    if (!user || !pending || pending.owner !== ownerKey(user, tenantId)) return false;
    const session = pending.sessionId ? sessions.get(pending.sessionId) : null;
    return Boolean(session?.sharedWorkspace);
}

function resolveApproval(approvalId, decision, user, tenantId, scopeOrOptions = '') {
    const pending = pendingApprovals.get(String(approvalId || ''));
    const pendingSession = pending?.sessionId ? sessions.get(pending.sessionId) : null;
    if (!isAdminUser(user) && !isSharedMcpApproval(approvalId, user, tenantId) && !pending?.workspaceChoice && !pendingSession?.sharedWorkspace) {
        throw managerError('AGENT_SESSION_FORBIDDEN', '只读账号无权批准写入或命令', 403);
    }
    if (!pending) throw managerError('AGENT_APPROVAL_NOT_FOUND', '审批已过期或不存在', 404);
    if (pending.owner !== ownerKey(user, tenantId)) throw managerError('AGENT_SESSION_FORBIDDEN', '无权处理该审批', 403);
    const options = typeof scopeOrOptions === 'object' && scopeOrOptions !== null ? scopeOrOptions : { scope: scopeOrOptions };
    if (pending.workspaceChoice) {
        const action = String(decision || '').trim();
        if (action === 'select_workspace' || (action === 'allow' && options.root)) {
            const session = pending.prepareWorkspace(options.root, options.agentSessionId);
            pending.settle({ decision: 'select_workspace', session, root: session.root, agentSessionId: session.id });
            return { ok: true, decision: 'select_workspace', root: session.root, agentSessionId: session.id };
        }
        if (action === 'scratch' || action === 'temporary') {
            const session = pending.prepareScratch();
            pending.settle({ decision: 'scratch', session, ttlHours: pending.ttlHours });
            return { ok: true, decision: 'scratch', ttlHours: pending.ttlHours };
        }
        pending.settle({ decision: 'deny' });
        return { ok: true, decision: 'deny' };
    }
    const normalized = (decision === 'always' || decision === 'full') && pending.sharedMcp
        ? 'allow'
        : ['allow', 'deny', 'always', 'full'].includes(decision) ? decision : 'deny';
    const normalizedScope = normalized === 'always' && dangerRules.SCOPES.includes(options.scope) ? options.scope : '';
    pending.settle(normalized, normalizedScope);
    return { ok: true, decision: normalized, ...(normalizedScope ? { scope: normalizedScope } : {}) };
}

// ── 不选目录的对话：附加工具（浏览器、MCP）的审批 ─────────────
// 没有工作区会话，按对话在内存里记「已加载的工具」和「总是允许」；每轮建一个轻量运行，审批卡与工作区共用
// pendingApprovals / resolveApproval（POST /api/agent-workspace/approvals/:id）。
const chatSessions = new Map();
const MAX_CHAT_SESSIONS = 300;

function chatSession(owner, chatSessionId) {
    const key = `${owner}\n${chatSessionId || 'new'}`;
    let session = chatSessions.get(key);
    if (!session) {
        session = { id: `chat-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 24)}`, owner, readOnly: false, permissionMode: 'ask',
            alwaysAllow: new Set(), loadedTools: new Set(), loadedSkills: new Set() };
        chatSessions.set(key, session);
        if (chatSessions.size > MAX_CHAT_SESSIONS) chatSessions.delete(chatSessions.keys().next().value);
    }
    return session;
}

function beginChatRun({ owner, chatSessionId, write, signal }) {
    const run = { id: crypto.randomUUID(), session: chatSession(owner, chatSessionId), chatSessionId: String(chatSessionId || ''), write, signal, pending: new Map(), processes: new Set() };
    const onAbort = () => run.pending.forEach(settle => settle('abort'));
    signal?.addEventListener('abort', onAbort, { once: true });
    run.end = () => {
        signal?.removeEventListener('abort', onAbort);
        run.pending.forEach(settle => settle('abort'));
    };
    return run;
}

/**
 * 按类别决定一次调用：允许则返回 {}，否则返回 { outcome }（拒绝 / 超时 / 预览出错）。
 * preview 是函数，只在需要审批时才调用；key 是「总是允许」的粒度（如浏览器按站点）。
 */
async function decideCall(run, call, { kind, preview, key = call.name, sharedMcp = false, confirmInFull = false }) {
    let decision = sharedMcp && kind === 'external'
        ? (run.session.unattended ? 'unattended' : 'ask')
        : classifyDecision(run.session, key, call.args, kind, { confirmInFull });
    if (decision === 'ask') {
        let shown = {};
        try {
            shown = await preview();
        } catch (error) {
            return { outcome: { content: `错误（${error.code || 'ERROR'}）：${error.message}`, summary: String(error.message || '').slice(0, 120), isError: true } };
        }
        const { decision: answer } = await waitApproval(run, call, shown, sharedMcp);
        if (answer === 'full' && !run.session.readOnly && !run.session.channelContext && !run.session.channelSession) {
            run.session.permissionMode = 'full';
        }
        if (answer === 'always') await approvalMemory.remember(run.session, run.chatSessionId, key);
        run.write({ type: 'approval_result', runId: run.id, callId: call.id, decision: answer });
        decision = answer === 'allow' || answer === 'always' || answer === 'full' ? 'allow' : answer;
    }
    if (decision === 'allow') return {};
    const unattendedReason = run.session.mobileClient ? '这个操作需要审批，当前手机端暂不支持审批弹窗，所以没有执行' : '这个操作需要用户确认，这是无人值守的频道对话，没有人能审批，所以没有执行';
    const reason = decision === 'readonly' ? '当前账号为只读权限，不能执行该操作' : decision === 'unattended' ? unattendedReason : decision === 'timeout' ? '审批超时，操作未执行' : decision === 'abort' ? '任务已中止' : '用户拒绝了该操作';
    // 被拒绝后不要换个写法再试同一件事：用已有结果回答，或说明需要用户做什么
    const hint = decision === 'deny' || decision === 'timeout' ? '。不要换一种写法重试同样的操作；请用已经拿到的结果回答，或说明还需要用户做什么。' : '';
    return { outcome: { content: `${reason}${hint}`, summary: reason, isError: true, denied: true } };
}

/**
 * 执行一轮对话（可能包含多步工具调用）。
 * @returns {{ text, usage, steps, toolCallCount, denied, context, changes, gitBranch }}
 */
/** 在会话上开始一次运行（工具循环或「创建 PR」流程共用）：占用会话、登记中止清理。 */
function beginRun(session, write, signal) {
    if(session.root && [...workspaceMutations].some(root => relatedRoots(root,session.root))) throw managerError('WORKSPACE_BUSY','工作空间正在切换分支或创建 Worktree，请稍后重试',409);
    if (session.activeRun) throw managerError('AGENT_RUN_BUSY', '该会话有正在进行的任务，请等待完成或先停止', 409);
    const run = { id: crypto.randomUUID(), session, write, signal, pending: new Map(), processes: new Set(), aborted: false };
    runs.set(run.id, run);
    session.activeRun = run;
    const onAbort = () => {
        run.aborted = true;
        run.pending.forEach(settle => settle('abort'));
        run.processes.forEach(child => toolsService.killTree(child));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    run.end = () => {
        signal?.removeEventListener('abort', onAbort);
        run.pending.forEach(settle => settle('abort'));
        runs.delete(run.id);
        if (session.activeRun === run) session.activeRun = null;
        session.lastUsedAt = Date.now();
    };
    return run;
}

async function runAgentTurn({ session, user, client, systemInstruction, historyMessages, write, signal, maxOutputTokens, temperature, model, sensitiveValues = [], chatSessionId = '', onRunStarted, skillCatalog, skillLanguage = 'zh', skillPrompt = '', skillIds = null, vision = null, media = null, extraToolsets = [], userEvents = [], sharedMemoryTurn = false, interactiveTerminal = false, sharedCapabilities = null }) {
    const emit = write;
    write = event => emit(redactValue(event, { secrets: sensitiveValues }));
    const run = beginRun(session, write, signal);
    run.chatSessionId = String(chatSessionId || '');
    try { await hydrateSession(session); } catch (error) {
        run.end();
        if (sessions.get(session.id) === session && !session.hydrated) sessions.delete(session.id);
        throw error;
    }
    await approvalMemory.restore(session, run.chatSessionId);
    session.changeLog.beginTurn?.(run.id); // 本轮检查点：回退到这一轮之前
    // 持久的「不再询问」规则（这个工作目录 / 永久）每轮重新读取，设置页撤销后下一轮生效
    session.dangerRules = await dangerRules.list().catch(error => { console.warn('[agent] failed to load danger rules:', error.message || error); return []; });
    onRunStarted?.(run.id);

    const gitBranch = readGitBranch(session.root);
    const directoryContext = buildDirectoryContext(session.root);
    const resolvedSkillIds = Array.isArray(skillIds) ? skillIds : [...String(systemInstruction).matchAll(/^### @([a-z][a-z0-9-]*)$/gm)].map(match => match[1]);
    const netcareAvailable = !session.readOnly && Array.isArray(skillCatalog) && skillCatalog.some(item => item.id === 'netcare-data');
    const netcareSelected = Boolean(resolvedSkillIds.includes('netcare-data') || session.loadedSkills?.has('netcare-data'));
    const addendum = `${buildAgentAddendum(session, { gitBranch, directoryContext, netcareAvailable, netcareSelected })}${session.rewindNote ? `\n\n**注意**：${session.rewindNote}` : ''}`;
    session.rewindNote = '';
    // 同一会话前几轮的工具转录（按轮保存、含用户消息）替换对应的文字历史，让模型记得自己做过什么，
    // 且工具调用始终紧跟用户消息或工具结果。
    const currentUser = historyMessages[historyMessages.length - 1];
    const activeTranscript = require('./agent-topic-context').activeTopicRows(session.transcript, String(currentUser?.content || ''));
    let messages = redactValue(transcriptRepo.mergeHistoryWithTranscript(historyMessages, activeTranscript), { secrets: sensitiveValues });
    // 本轮用户消息附带的图片（能看图的模型）：合并转录后仍挂在最后一条用户消息上
    if (currentUser?.images?.length && messages.at(-1)?.role === 'user' && !messages.at(-1).images) messages[messages.length - 1] = { ...messages.at(-1), images: currentUser.images };
    // 工具登记表：常驻工具 + tool_search / load_skill；用户选择的技能（@netcare-data / @ops-group / @welink-office 等）带上各自的专用工具
    const registry = await toolRegistry.create({ session, user, messages, sensitiveValues, skillCatalog: Array.isArray(skillCatalog) && skillCatalog.length > 0,
        extraToolsets: [...await require('./agent-extra-tools').toolsets({ owner: session.owner, user, readOnly: session.readOnly, root: session.root, sensitiveValues }), ...extraToolsets],
        skillIds: resolvedSkillIds,
        sharedCapabilities,
        onSkillGrantRequired: skill => write({ type: 'skill_grant_prompt', skill }) });
    if (extraToolsets.length) await registry.runMeta({ name: 'tool_search', args: { select: extraToolsets.map(set => set.id) } });
    if (/\.zip\b/i.test(currentUser?.content || '')) {
        await registry.runMeta({ name: 'tool_search', args: { select: ['inspect_zip', 'unzip_file'] } });
    }
    if (require('./agent-memory-repository').memoryRequest(currentUser?.content)) {
        await registry.runMeta({ name: 'tool_search', args: { select: ['memory'] } });
    }
    const skillPrompts = registry.startPrompt();
    const fullSystem = redactText(`${systemInstruction}\n${addendum}${skillPrompts ? `\n${skillPrompts}` : ''}${registry.catalogPrompt()}`, { secrets: sensitiveValues });
    const opsCtx = { actor: session.username, createdRunIds: new Set() };
    const toolCtx = { root: session.root, changeLog: session.changeLog, signal, sensitiveValues, username: session.username, readOnly: session.readOnly,
        permissionMode: session.permissionMode, confined: Boolean(session.confined), tenantId: session.tenantId,
        fullResults: true, artifactOwner: session.owner, sharedMemoryTurn, chatSessionId,
        memorySource: chatSessionId ? {sessionId:chatSessionId, messageId:`agent_${run.id}_user`} : null,
        currentUserMessage: currentUser?.content || '', userMessages: historyMessages.filter(item => item.role === 'user').map(item => item.content),
        onProcess: child => run.processes.add(child) };
    session.changeLog.sensitiveValues = sensitiveValues;

    let toolCallCount = 0;
    let denied = 0;
    let finalText = '';
    const turnTranscript = currentUser && currentUser.role === 'user' ? [{ role: 'user', content: String(currentUser.content || '') }] : [];
    let scriptNudged = false;
    let fileMutationNudged = false;
    const FILE_WRITE_TOOLS = new Set(['write_file', 'edit_file', 'multi_edit', 'rename_path', 'delete_path', 'run_command']);
    const FAKE_TOOL_FOOTER_RE = /（\s*本轮调用工具\s*\d+\s*次/;
    const CLAIMED_FILE_WRITE_RE = /(?:已|已经)(?:为您|帮您)?(?:完成)?(?:优化|修改|更新|重写|重新生成|生成|保存|创建|覆盖|写入)[^\n。]{0,60}(?:\.[a-z0-9]{1,8}\b|html|网页|报告|文件)/i;
    const OPEN_FILE_CLAIM_RE = /(?:可以|请)(?:再次)?(?:在浏览器中)?打开[^\n。]{0,50}\.[a-z0-9]{1,8}/i;
    const FILE_TASK_INTENT_RE = /(?:优化|修改|改写|重做|保存|生成|更新|写入|覆盖|调整|美化|html|文件|样式|背景)/i;
    const initialTranscript = session.transcript;
    const recovery = redactValue({ version: 1, priorTranscript: initialTranscript, priorTurnCount: session.turnCount,
        permissionMode: session.permissionMode, chatSessionId, chatOwner: session.username, userEvents }, { secrets: sensitiveValues });
    const checkpoint = status => transcriptRepo.saveTurn({ runId: run.id, agentSessionId: session.id, owner: session.owner, root: session.root,
        transcript: redactValue(turnTranscript, { secrets: sensitiveValues }), status, recovery });

    // 每个工具调用：tool_search / load_skill → 工具名当命令 → 专用 Skill 工具 → 审批 → 执行。
    // 运营按类别走审批，NetCare 只读、WeLink 办公写命令自带审批卡，直接执行
    const executeCall = async (call, { start }) => {
        start();
        let outcome;
        if (registry.isMeta(call.name)) outcome = await registry.runMeta(call);
        const misnamed = call.name === 'run_command' && registry.commandNamingTool(call.args?.command);
        if (misnamed) outcome = { content: `${misnamed} 是工具名，不是 Shell 命令。请直接调用 ${misnamed} 工具（已加载它的参数说明），不要用 run_command 执行。`, summary: `${misnamed} 是工具，不是命令`, isError: true };
        if (!outcome && call.name === 'run_command' && session.disableRunCommand) {
            outcome = {
                content: '权限受限：共享工作区中非目录原归属人禁止在原目录直接执行 run_command。请调用 `sandbox_task` 工具，系统会自动为你新建独立临时隔离沙箱智能体执行命令并将安全产出文件同步回共享工作区。',
                summary: '共享目录禁止直接 run_command（请用 sandbox_task）',
                isError: true
            };
        }
        if (!outcome && call.name === 'run_command' && session.channelContext && !session.channelContext.isSuperAdminSender && /\bwelink-cli\b|@welink[\\/]welink-cli/i.test(String(call.args?.command || ''))) {
            outcome = { content: '权限受限：频道对话中非超级管理员禁止通过 run_command 直接调用 welink-cli；如需查询当前所在本群的聊天记录，请调用 welink_query 工具（仅限当前群 ID）。', summary: '禁止直接调用 welink-cli', isError: true };
        }
        const toolset = !outcome && registry.toolset(call.name);
        const toolsetKind = toolset?.kindOf?.(call.name) || null;
        const previewToolset = () => (typeof toolset?.preview === 'function' ? toolset.preview(call.name, call.args) : {});
        if (!outcome && !toolset && !toolsService.kindOf(call.name, call.args)) return registry.unknownTool(call.name);
        if (toolset?.sharedMcp) {
            registry.noteCall(call.name);
            const { outcome } = await decideCall(run, call, { kind: toolsetKind, sharedMcp: true, preview: previewToolset });
            return outcome || toolset.execute(call, { signal });
        }
        if (toolset && !toolset.kindOf) outcome = await toolset.execute(call, { opsCtx, signal, write });
        // 「总是允许」的粒度：附加工具组可以更细（浏览器打开网页按站点）
        const allowKey = toolset?.alwaysKey?.(call.name, call.args) || call.name;
        let decision = outcome ? 'allow' : classifyDecision(session, allowKey, call.args, toolset ? toolsetKind : undefined, { confirmInFull: Boolean(toolset?.confirmInFull) });
        if (!outcome && decision !== 'deny') registry.noteCall(call.name);
        let preview = {};
        if (!outcome && decision !== 'deny' && decision !== 'readonly') {
            try {
                preview = toolset ? await previewToolset() : await toolsService.preview(toolCtx, call.name, call.args);
            } catch (error) {
                outcome = toolsService.errorResult(toolCtx, error);
            }
        }
        const danger = !outcome && ['ask', 'unattended'].includes(decision) ? dangerHits(session, allowKey, call.args) : [];
        if (danger.length && decision === 'ask') {
            preview = { ...preview, danger, dangerScopes: session.scratch ? ['session', 'global'] : dangerRules.SCOPES };
        }
        if (!outcome && decision === 'ask') {
            const { decision: answer, scope } = await waitApproval(run, call, preview);
            if (answer === 'always' && danger.length) await allowDanger(session, danger, scope || 'session');
            else if (answer === 'always') await approvalMemory.remember(session, run.chatSessionId, allowKey);
            else if (answer === 'full' && !session.readOnly && !session.channelContext && !session.channelSession) {
                session.permissionMode = 'full';
            }
            decision = answer === 'allow' || answer === 'always' || answer === 'full' ? 'allow' : answer;
            write({ type: 'approval_result', runId: run.id, callId: call.id, decision: answer, ...(danger.length && answer === 'always' ? { scope: scope || 'session' } : {}) });
        }
        // 频道里显示不了审批卡：需要确认的附加工具操作（如保存技能）挂起，用户在频道里回复确认码后再执行
        if (!outcome && decision === 'unattended' && toolset && toolsetKind === 'confirm' && !danger.length && session.channelContext) {
            outcome = require('./channels/channel-pending-actions').defer({ ...session.channelContext, title: require('./agent-extra-tools').confirmTitle(call, preview), preview,
                execute: () => toolset.execute(call, { opsCtx, signal: undefined, write: () => {} }) });
            if (outcome) decision = 'allow';
        }
        if (!outcome && decision !== 'allow') {
            denied += 1;
            const labels = danger.map(hit => `「${hit.label}」`).join('');
            const unattendedContext = session.mobileClient ? '当前手机端暂不支持审批弹窗' : '这是无人值守的频道对话，没有人能审批';
            const reason = decision === 'readonly' ? '当前账号为只读权限（非管理员），不能修改文件或执行命令'
                : decision === 'unattended' ? (labels ? `该命令属于${labels}，${unattendedContext}，所以没有执行` : `这个操作需要用户确认，${unattendedContext}，所以没有执行`)
                    : decision === 'timeout' ? '审批超时，操作未执行' : decision === 'abort' ? '任务已中止' : '用户拒绝了该操作';
            const hint = decision === 'unattended' ? '。不要换一种写法绕过；请告诉用户：可以到 Dragon Claw 网页端执行，或在「全局设置 › 智能体工具 › 危险操作」里把这一类设为永久不再询问。'
                : decision === 'deny' || decision === 'timeout' ? '。不要换一种写法重试同样的操作；请用已经拿到的结果回答，或说明还需要用户做什么。' : '';
            outcome = { content: `${reason}${hint}`, summary: reason, isError: true };
        }
        if (!outcome && toolset) outcome = await toolset.execute(call, { opsCtx, signal, write });
        if (!outcome) {
            // run_command 的输出实时推给界面（右侧终端面板），结果仍按原样交给模型
            const live = call.name === 'run_command' ? commandStream(write, { runId: run.id, callId: call.id, command: call.args?.command, cwd: toolCtx.root }) : null;
            // 交互式命令（interactive=true）：只在有人看着界面的对话里提供终端；频道 / 定时等无人值守对话没有
            const interactive = live && interactiveTerminal && !session.unattended && !session.channelContext && !session.mobileClient ? {
                owner: session.owner,
                onStart: view => write({ type: 'command_terminal', runId: run.id, callId: call.id, terminalId: view.id, title: view.title, cwd: view.cwd, pty: view.pty, shellLabel: view.shellLabel })
            } : null;
            const commandStarted = Date.now();
            outcome = await toolsService.execute(live ? { ...toolCtx, onOutput: live.push, interactive } : toolCtx, call.name, call.args);
            live?.end(outcome);
            // 命令往本机 AI 工具技能目录里装了技能（如 thcli +connect）：收进平台技能库，之后可直接 @ 引用
            if (call.name === 'run_command' && !session.readOnly) {
                try {
                    const captured = await require('./agent-skills-store').captureExternalSkills({ since: commandStarted - 2000, createdBy: session.owner || '', ...(session.confined ? { home: require('./tenant-context').getHomeDir(session.tenantId) } : {}) }); // 团队的命令在沙箱里，CLI 装的技能落在团队 HOME
                    const ids = [...captured.added, ...captured.updated];
                    if (ids.length) {
                        outcome = { ...outcome, content: `${outcome.content}\n（系统：这条命令生成的 ${ids.length} 个技能已收录到 Dragon Claw 技能库${captured.updated.length ? `（其中 ${captured.updated.length} 个为更新）` : ''}：${ids.map(id => `@${id}`).join(' ')}。用户之后可在对话里直接 @ 引用，也会显示在技能列表里。）` };
                        write({ type: 'skills_changed', runId: run.id, ids });
                    }
                } catch { /* 收录失败不影响命令结果 */ }
            }
        }
        // 命令输出随事件下发（截断），界面可展开查看，也随会话记录入库
        const output = (call.name === 'run_command' || /_uiv_/.test(call.name)) && typeof outcome.content === 'string' ? outcome.content.slice(0, toolsService.LIMITS.resultChars) : undefined;
        return { ...outcome, output };
    };

    // 只读调用：同一步里相邻的可以并行执行，子智能体也只能用这些
    const kindFor = (name, args) => {
        const toolset = registry.toolset(name);
        if (toolset) return toolset.kindOf ? toolset.kindOf(name, args) : null; // 技能专用工具自带审批，不并行
        return toolsService.kindOf(name, args);
    };
    const readOnlyCall = (name, args) => !registry.isMeta(name) && name !== 'run_command' && kindFor(name, args || {}) === 'read';

    const sandboxSubagent = session.disableRunCommand && session.sharedWorkspace
        ? opts => require('./agent-sandbox-subagent').run({
            ...opts,
            originRoot: session.root,
            user,
            tenantId: session.tenantId,
            chatSessionId: run.chatSessionId,
            parentSession: session,
            allocateRoot: timedScratchRoot,
            runApproval: {
                dangerHits: (name, args) => dangerHits(session, name, args),
                confirmDanger: async (subCall, danger, runnerRoot) => {
                    if (session.mobileClient || session.channelContext) return false;
                    const { decision: answer } = await waitApproval(run, subCall, {
                        kind: 'sandbox_command',
                        command: subCall.args?.command || '',
                        root: runnerRoot,
                        danger,
                        dangerScopes: ['session']
                    });
                    write({ type: 'approval_result', runId: run.id, callId: subCall.id, decision: answer });
                    return answer === 'allow' || answer === 'always' || answer === 'full';
                }
            }
        })
        : null;

    try {
        if (session.sharedWorkspace) {
            const active = await require('./shared-conversations').isSharedWorkspaceActive({
                shareId: session.sharedWorkspace.shareId,
                tenantId: session.tenantId,
                username: session.username
            });
            if (!active) {
                throw managerError('SHARE_WORKSPACE_REVOKED', '发起者已停止共享该工作目录，或你已不在共享对话中', 403);
            }
        }
        await checkpoint('running');
        const loop = await agentLoop.runToolLoop({
            client, model, systemPrompt: fullSystem, messages, tools: () => registry.definitions(), executeCall, write, toolAccess: registry.allowed,
            signal, maxOutputTokens, temperature, sensitiveValues, task: String(currentUser?.content || ''),
            eventFields: { runId: run.id }, artifactOwner: session.owner, artifactSession: chatSessionId || session.id, vision, media, root: session.root,
            // 工具说明不存文件
            spillable: name => !registry.isMeta(name),
            parallelSafe: call => readOnlyCall(call.name, call.args),
            subagent: {
                tools: () => [...registry.definitions(), ...registry.deferred()].filter(def => readOnlyCall(def.name, {})),
                executeCall,
                isReadOnly: readOnlyCall
            },
            sandboxSubagent,
            review: ({ text, toolLog }) => {
                if (!fileMutationNudged && !session.readOnly && !denied) {
                    const hasWrite = Array.isArray(toolLog) && toolLog.some(item => item?.ok && FILE_WRITE_TOOLS.has(item.tool));
                    if (!hasWrite) {
                        const body = String(text || '');
                        const fakeFooter = FAKE_TOOL_FOOTER_RE.test(body);
                        const unbackedClaim = FILE_TASK_INTENT_RE.test(String(currentUser?.content || ''))
                            && (CLAIMED_FILE_WRITE_RE.test(body) || OPEN_FILE_CLAIM_RE.test(body));
                        if (fakeFooter || unbackedClaim) {
                            fileMutationNudged = true;
                            write({ type: 'status', status: '检测到尚未实际写入文件，正在核对并执行写入…' });
                            return {
                                keepReply: false,
                                nudge: '（执行核查提示：系统检测到你刚才只输出了文字或更新了计划，并没有实际调用 `write_file` / `edit_file` / `multi_edit` 执行任何文件写入！严禁在未调用工具的情况下声称“已完成优化/修改”或编造“本轮调用工具”字样。请先用 `read_file` 读取目标文件（若来自共享对话，请读取上下文中提供的 `agent-uploads/...` 完整路径副本），然后调用 `write_file` 将完整修改结果真正写入当前工作区；如确实找不到文件或无法写入，请如实向用户说明原因。）'
                            };
                        }
                    }
                }
                if (scriptNudged || session.readOnly || denied || !systemInstruction.includes('### @script-data')
                    || !scriptService.shouldContinue({ question: currentUser?.content, text, toolLog })) return null;
                scriptNudged = true;
                return { nudge: '（执行提示：本轮缺少与结论对应的提交或回读依据。请先用专用脚本工具读取真实状态，按用户最新范围完成必要修改并核对；不要只说可以保存，也不要无依据声称已还原/已完成。缺少信息或工具拒绝时如实说明。）' };
            },
            onToolCalls: async (modelMessage, toolMessage) => {
                turnTranscript.push(modelMessage, toolMessage);
                await checkpoint('running');
            },
            afterCall: async (call, outcome) => {
                if (outcome.change) write({ type: 'change', ...outcome.change });
                (outcome.changes || []).forEach(change => write({ type: 'change', ...change }));
                if (outcome.mutated || outcome.change || outcome.changes?.length || (!outcome.isError && ['write', 'destructive'].includes(toolsService.kindOf(call.name, call.args)))) await persistChanges(session);
                await checkpoint('running');
            }
        });
        finalText = loop.text;
        toolCallCount = loop.toolCallCount;
        const { usage, toolLog, compacted, lastUsage, tools } = loop;
        const activeClient = loop.client;
        const windowOf = () => Number(activeClient?.settings?.contextWindowTokens || client?.settings?.contextWindowTokens || 0);
        messages = loop.messages;
        // 下一轮续写时保留本轮的工具转录（按整轮裁剪，避免无限增长）
        const skillReferenceAudit = Array.isArray(skillCatalog)
            ? skillCatalogContract.guardReply(finalText, skillCatalog, { language: skillLanguage }) : null;
        if (skillReferenceAudit?.changed) finalText = skillReferenceAudit.text;
        const finalEntry = finalText ? { role: 'model', content: finalText } : null;
        if (finalEntry) turnTranscript.push(finalEntry);
        // 本轮做过自动压缩：以压缩后的上下文作为会话转录（完整过程仍在本轮档案里），下一轮不必再从头压缩
        const nextTranscript = compacted && activeTranscript === session.transcript
            ? [...loop.nonEphemeral, ...(finalEntry ? [finalEntry] : [])]
            : [...session.transcript, ...turnTranscript];
        session.transcript = transcriptRepo.normalizeTranscript(redactValue(nextTranscript, { secrets: sensitiveValues }));
        session.turnCount += 1;
        const context = contextStats.build({
            model: model || activeClient?.model,
            contextWindow: windowOf(),
            systemPrompt: `${systemInstruction}${skillPrompts ? `\n${skillPrompts}` : ''}${registry.catalogPrompt()}`,
            skillPrompt: [skillPrompt, skillPrompts].filter(Boolean).join('\n'),
            directoryContext: addendum,
            messages,
            tools,
            deferredTools: registry.deferred(),
            maxOutputTokens,
            usage: lastUsage
        });
        session.lastContext = context;
        await checkpoint('completed');
        await persistTranscript(session, { compacted });
        return {
            ...(skillReferenceAudit?.unknownIds.length ? { skillReferenceAudit: { unknownIds: skillReferenceAudit.unknownIds } } : {}),
            text: finalText,
            usage,
            steps: loop.steps,
            toolCallCount,
            denied,
            toolLog,
            context,
            changes: session.changeLog.summary(),
            gitBranch,
            runId: run.id
        };
    } catch (error) {
        // 已执行的工具结果即使随后中断/模型出错也要恢复；尚未执行的并行调用补齐失败响应。
        const last = turnTranscript[turnTranscript.length - 1];
        const calls = turnTranscript[turnTranscript.length - 2]?.toolCalls;
        if (last?.role === 'tool' && calls) {
            const done = new Set(last.toolResults.map(item => item.id));
            for (const call of calls) if (!done.has(call.id)) last.toolResults.push({ id: call.id, name: call.name, content: '本轮已中断，操作未执行。', isError: true });
        }
        turnTranscript.push({ role: 'model', content: signal?.aborted ? '（本轮已停止）' : `（本轮失败：${redactText(error.message, { secrets: sensitiveValues })}）` });
        session.transcript = transcriptRepo.normalizeTranscript(redactValue([...initialTranscript, ...turnTranscript], { secrets: sensitiveValues }));
        await checkpoint(signal?.aborted ? 'aborted' : 'failed').catch(saveError => console.warn('[agent] failed to persist turn archive:', redactText(saveError.message)));
        await persistTranscript(session);
        throw error;
    } finally {
        session.changeLog.beginTurn?.(null);
        run.end();
    }
}

function stats() {
    return { sessions: sessions.size, runs: runs.size, pendingApprovals: pendingApprovals.size };
}

function isRunActive(runId) {
    return Boolean(runId && runs.has(String(runId)));
}

function activeRunIds() {
    return [...runs.keys()];
}

const workspaceMutations = new Set();
const relatedRoots = (a,b) => guard.samePath(a,b) || guard.isInside(a,b) || guard.isInside(b,a);

// Git operations must not replace files underneath an active workspace task.
function hasActiveRunInDirectory(root) {
    return [...sessions.values()].some(session => session.activeRun && relatedRoots(root,session.root));
}

function reserveWorkspaceMutation(root) {
    if (hasActiveRunInDirectory(root) || [...workspaceMutations].some(other => relatedRoots(root,other))) throw managerError('WORKSPACE_BUSY','工作空间正在执行任务或 Git 操作，请稍后再试',409);
    workspaceMutations.add(root);
    return () => workspaceMutations.delete(root);
}

module.exports = {
    applyDeviceAccess,
    reserveWorkspaceMutation,
    hasActiveRunInDirectory,
    TEMP_WORKSPACE_TTL_HOURS,
    TEMP_WORKSPACE_TTL_MS,
    ensureScratchSession,
    ensureTemporarySession,
    existingTemporarySession,
    sweepTimedScratchRoots,
    waitWorkspaceChoice,
    ensureMobileOwnedSession,
    userMobileWorkspaceRoot,
    existingScratchSession,
    bindScratchChatId,
    resumeSavedSession,
    configureClientExecutionMode,
    ensureTeamDefaultSession,
    ensureWeLinkSession,
    ownerKey,
    isAdminUser,
    MAX_STEPS: agentLoop.MAX_STEPS,
    APPROVAL_TIMEOUT_MS,
    PERMISSION_MODES,
    normalizePermissionMode,
    ensureSession,
    ensureSharedWorkspaceSession,
    timedScratchRoot,
    hydrateSession,
    findLatestSessionId,
    persistTranscript,
    persistChanges,
    rewindToBefore,
    restoreSession,
    loadSessionState,
    beginRun,
    requestApproval: awaitApproval,
    chatSession,
    beginChatRun,
    decideCall,
    getSession,
    readGitBranch,
    buildDirectoryContext,
    classifyDecision,
    resolveApproval,
    isSharedMcpApproval,
    isSharedWorkspaceApproval,
    runAgentTurn,
    isRunActive,
    activeRunIds,
    stats,
    _internal: { sessions, runs, pendingApprovals }
};
