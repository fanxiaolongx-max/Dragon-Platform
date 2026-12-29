#!/usr/bin/env node
// 推送前检查：待推送的提交里若有真实微信号、群 ID、微信库文件，或在微信相关文件里写了本机通讯录中的名字，就拦下。
// 仓库是公开的，推上去就收不回来。只报文件和行号，不打印命中的内容。
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { findWechatIds } = require('../backend/models/wechat-leak-guard');

const RELATED = /wechat|weixin|chat-history/i;
const DATA_FILE = /(^|\/)data\/private\/|wechat-local-vault\/|(^|\/)(?:contact|message_\d+|session)\.db/i;
// 代码里只看像人名/群名的字段，免得把普通短句当成名字；说明文档里的引号内容全部检查
const NAME_FIELD = /name|header|title|nick|remark|alias|contact|text\s*:/i;
const quoted = line => [...line.matchAll(/["'`「“]([^"'`「」“”]{2,40})["'`」”]/g)].map(m => m[1].trim());

function scan(patch, names = new Set()) {
    const hits = new Set();
    let file = '', line = 0;
    for (const row of patch.split('\n')) {
        if (row.startsWith('+++ ')) {
            file = row.slice(4).replace(/^"?b\//, '').replace(/"$/, '');
            if (DATA_FILE.test(file)) hits.add(`${file}（微信数据文件）`);
        } else if (row.startsWith('@@')) line = Number(/\+(\d+)/.exec(row)?.[1] || 1) - 1;
        else if (row.startsWith('+')) {
            line++;
            if (findWechatIds(row).length) hits.add(`${file}:${line}（微信号或群 ID）`);
            else if (RELATED.test(file) && (/\.md$/i.test(file) || NAME_FIELD.test(row)) && quoted(row).some(text => names.has(text))) hits.add(`${file}:${line}（通讯录里的名字）`);
        } else if (row.startsWith(' ')) line++;
        else if (row.startsWith('Binary files') && DATA_FILE.test(row)) hits.add(`${row.slice(0, 160)}（微信数据文件）`);
    }
    return [...hits];
}

// 只在装了本机微信库的电脑上有；没有就只查标识和文件
function contactNames() {
    try {
        const config = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config/wechat-local-vault.json'), 'utf8'));
        const db = path.join(config.decrypted_dir, 'contact', 'contact.db');
        if (!fs.existsSync(db)) return new Set();
        const out = execFileSync('sqlite3', ['-readonly', '-json', db, 'SELECT nick_name AS a, remark AS b FROM contact'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
        // 两个字的昵称、纯英文词和“微信团队”等太常见，会误拦
        return new Set(JSON.parse(out || '[]').flatMap(row => [row.a, row.b]).map(s => String(s || '').trim())
            .filter(s => /[一-龥]{2}/.test(s) && s.length >= 3 && !/^\[.*\]$|^(微信|文件传输|朋友圈|公众号|订阅号|服务号|聊天记录|联系人|群聊)/.test(s)));
    } catch { return null; }
}

if (require.main === module) {
    const refs = fs.readFileSync(0, 'utf8').trim().split('\n').map(row => row.split(' ')[1]).filter(sha => sha && !/^0+$/.test(sha));
    const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
    const names = contactNames();
    if (!names) console.warn('[wechat-guard] 读不到本机通讯录，只检查微信号、群 ID 和数据文件。');
    const hits = refs.flatMap(sha => scan(git(['-c', 'core.quotePath=false', 'log', '-p', '--no-color', '--no-ext-diff', '--format=', sha, '--not', '--remotes']), names || new Set()));
    if (hits.length) {
        console.error(`[wechat-guard] 已拦下推送：发现疑似真实微信数据。请换成虚构内容，并改写含有它的提交后再推。\n  ${[...new Set(hits)].slice(0, 30).join('\n  ')}`);
        process.exit(1);
    }
    console.log('[wechat-guard] 检查通过，没有微信数据。');
}

module.exports = { scan, contactNames };
