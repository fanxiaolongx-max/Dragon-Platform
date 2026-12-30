// 按频道取配置仓库，以及各频道共有的能力差异。新增频道时在这里登记，避免各处写「不是微信就是 WeLink」。
const REPOSITORIES = {
    welink: () => require('./welink-config-repository'),
    weixin: () => require('./weixin-config-repository'),
    telegram: () => require('./telegram-config-repository'),
    whatsapp: () => require('./whatsapp-config-repository')
};
const LABELS = { welink: 'WeLink', weixin: '微信', telegram: 'Telegram', whatsapp: 'WhatsApp' };

const isChannel = channel => Object.hasOwn(REPOSITORIES, String(channel));
function configRepository(channel) {
    if (!isChannel(channel)) throw Object.assign(new Error(`不支持的频道：${channel}`), { statusCode: 400, code: 'CHANNEL_UNSUPPORTED' });
    return REPOSITORIES[channel]();
}
/** 能否主动推送到群 */
const supportsGroupPush = channel => channel !== 'weixin';
/** 跟进任务只支持单聊的频道（没有按账号 @ 群成员的能力） */
const followupsDirectOnly = channel => channel === 'weixin' || channel === 'telegram' || channel === 'whatsapp';

module.exports = { IDS: Object.keys(REPOSITORIES), LABELS, isChannel, configRepository, supportsGroupPush, followupsDirectOnly };
