// 全新数据目录会自动装入内置示例月报（ai-report-repository 的 exampleReports）。
// 浏览器验收用例要从「空白新月报」开始：先让仓库装一次示例，再删掉——仓库记得已装过，不会再装回来，
// 等同于用户删掉了示例月报。只在用例自己的临时 TOOLS_DATA_DIR 里操作。
async function removeBundledExampleReports() {
    const reports = require('../../backend/models/ai-report-repository');
    const ids = new Set(reports.exampleReports().map(example => example.id));
    for (const item of await reports.list()) {
        if (ids.has(item.id)) await reports.remove(item.id);
    }
}

module.exports = { removeBundledExampleReports };
