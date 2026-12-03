---
name: 做Excel表格
name_en: Build Excel sheets
description: 生成格式规范、公式正确的 Excel：数据表、汇总报表、填报模板
description_en: Build clean Excel workbooks with correct formulas: data tables, summaries and fill-in templates
workspace: false
order: 12
icon: 📈
tools: office
---

# 做 Excel 表格 / Build Excel sheets

目标：交付一份拿来就能用的 .xlsx：格式统一、数字格式正确、公式不报错。用 create_spreadsheet，表头配色、列宽、冻结、筛选由系统处理。

## 1. 数据从哪来
- 用户上传的表格：先 query_data 看结构、做汇总，不要心算或数行。
- 平台数据：用 list_databases / read_database_table 查询。
- **不要编造数据**。做模板时用 blank_rows 留空行，或只放 1–2 行示例并在 notes 里说明。

## 2. 设计工作表
- 一张表只放一类数据：明细一张、汇总一张；汇总表放在前面。
- 每列设 format：金额 currency、数量 int、比例 percent（填小数 0.32 或 “32%”）、日期 date。
- 需要合计的列设 total（sum / avg / count / min / max），合计行会随筛选变化。
- 指标高亮用 conditional：完成率 colorScale、排名或数值大小 dataBar、低于目标 below（tone=bad）。
- 填报模板：列上设 options 做下拉选项，blank_rows 留出填写行，notes 写填写说明。

## 3. 公式
- 单元格写 `"=..."` 就是公式；`{r}` 代表当前行号，`{first}` / `{last}` 代表数据首行和末行。
  - 行内计算：`"=C{r}*D{r}"`、`"=IF(E{r}>=0.95,\"达标\",\"未达标\")"`
  - 跨表引用：`"=SUM('明细'!E{first}:E{last})"` 时要确认对方表的行号（工具会返回每张表的数据行范围）。
- 能用公式的派生列就用公式，不要写死计算结果，方便用户改数后自动更新。
- 生成后系统会用 LibreOffice 重算，报告 #REF!、#DIV/0!、#NAME? 等错误，必须修掉再交付。

## 4. 生成后自查
看工具返回的总览图和提醒：列是否太窄、数字格式是否正确、合计是否合理。有问题改参数后用同一 path 重新生成。

## 5. 交付
回复里把完整文件路径单独写一行（界面会显示文件卡片，可预览、下载），说明有哪些工作表、关键公式和使用方法。Excel 里暂不生成图表：需要图表时建议另做 PPT 或 Word（可用 create_presentation 的 chart 页）。
