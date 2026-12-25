// 屏保额度：只取百分比，凭据和账号信息不进屏保进程。
'use strict';
const rowsOf = result => require('../../backend/models/device-status').agentRows(result).map(({ name, five, week }) => ({ name, five, week }));

/** 在后端进程里运行：按本机桌面 Agent 绑定的账号读取，与网页额度栏同一份数据；没有连接时返回空。 */
async function readBoundQuota() {
    const bound = await require('../../backend/models/desktop-agents/binding').current();
    if (!bound) return [];
    return require('../../backend/models/tenant-context').runWithTenant(bound.tenant_id, async () => {
        try { return rowsOf(await require('../../backend/models/desktop-agents/quota').read(bound.owner)); }
        catch (error) { if ([403, 409].includes(error?.status)) return []; throw error; }   // 连接已关闭或换了账号
    });
}
module.exports = { readBoundQuota };
