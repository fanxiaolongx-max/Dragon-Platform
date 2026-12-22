const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { initializeBuiltinTools, setCachedBuiltinPreview } = require('./builtin-tools-sync');
const repo = require('./custom-tools-repository');
const { getDataDir, runWithTenant } = require('./tenant-context');

const pendingStartupByTenant = new Map();

function runInitializeInWorker(options, logger) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(path.join(__dirname, '../workers/builtin-tools-startup-worker.js'), {
            workerData: options
        });
        let settled = false;
        const replayLogs = logs => {
            for (const entry of Array.isArray(logs) ? logs : []) {
                if (entry.level === 'warn') logger.warn(entry.message);
                else logger.log(entry.message);
            }
        };
        const finish = (err, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err) reject(err);
            else resolve(value);
        };
        const timer = setTimeout(() => {
            worker.terminate().catch(() => {});
            finish(new Error('内置工具启动同步超时'));
        }, 120000);
        if (timer.unref) timer.unref();
        worker.on('message', message => {
            replayLogs(message?.logs);
            if (message?.ok) finish(null, message.result);
            else finish(new Error(message?.error || '内置工具启动同步失败'));
        });
        worker.on('error', err => finish(err));
        worker.on('exit', code => {
            if (!settled && code !== 0) finish(new Error(`内置工具同步工作线程异常退出 (${code})`));
        });
    });
}

// 只处理调用方选定的租户；文件、备份和 SQLite 注册信息必须在同一个租户上下文中更新。
async function initializeTenantBuiltinTools(tenantId, { logger = console, offMainThread = false } = {}) {
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(String(tenantId || ''))) throw new Error('无效的租户 ID');
    const task = runWithTenant(tenantId, async () => {
        const dataDir = getDataDir();
        const options = {
            sourceDir: repo.BUILTIN_TOOLS_DIR,
            targetDir: repo.getCustomToolsDir(),
            stateFile: path.join(dataDir, 'builtin-tools-sync-decisions.json'),
            backupRoot: path.join(dataDir, 'backups', 'builtin-tools')
        };
        let result;
        if (offMainThread) {
            try {
                result = await runInitializeInWorker(options, logger);
            } catch (workerErr) {
                logger.warn(`[custom-tools] 工作线程同步失败，回退主线程执行：${workerErr.message}`);
                result = initializeBuiltinTools({ ...options, logger });
            }
        } else {
            result = initializeBuiltinTools({ ...options, logger });
        }
        if (result?.postPreview) {
            setCachedBuiltinPreview({
                sourceDir: options.sourceDir,
                targetDir: options.targetDir,
                stateFile: options.stateFile,
                includeSkipped: false,
                preserveInstalledRelease: true
            }, result.postPreview);
        }
        const reconcile = await repo.reconcileToolsFromDisk();
        const changed = [...result.installed, ...result.adopted, ...result.updated];
        if (changed.length) await repo.markToolsUpdated(changed);
        if (reconcile.recovered.length) logger.log(`[custom-tools] 已根据磁盘清单恢复注册：${reconcile.recovered.join('、')}`);
        if (reconcile.unregistered.length) logger.warn(`[custom-tools] 发现未注册且无可信清单的目录：${reconcile.unregistered.join('、')}`);
        return { ...result, changed, reconcile };
    });
    pendingStartupByTenant.set(tenantId, task);
    try {
        return await task;
    } finally {
        if (pendingStartupByTenant.get(tenantId) === task) {
            pendingStartupByTenant.delete(tenantId);
        }
    }
}

async function waitForStartupBuiltinTools(tenantId = 'default') {
    const task = pendingStartupByTenant.get(tenantId);
    if (!task) return;
    try { await task; } catch (_) {}
}

module.exports = { initializeTenantBuiltinTools, waitForStartupBuiltinTools };
