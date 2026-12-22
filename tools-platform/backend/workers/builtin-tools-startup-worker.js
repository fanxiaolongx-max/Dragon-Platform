const { parentPort, workerData } = require('node:worker_threads');
const { initializeBuiltinTools } = require('../models/builtin-tools-sync');

const logs = [];
const logger = {
    log: message => logs.push({ level: 'log', message: String(message ?? '') }),
    warn: message => logs.push({ level: 'warn', message: String(message ?? '') })
};

try {
    const result = initializeBuiltinTools({
        ...(workerData || {}),
        logger
    });
    parentPort.postMessage({ ok: true, result, logs });
} catch (error) {
    parentPort.postMessage({
        ok: false,
        error: error && error.message ? error.message : String(error),
        status: error && error.status ? error.status : 500,
        logs
    });
}
