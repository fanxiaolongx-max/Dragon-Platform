---
name: 制作PPT
name_en: Make slides
description: 把材料或想法做成排版精美、可编辑的 PowerPoint，生成后自动预览自查
description_en: Turn notes or files into a polished, editable PowerPoint deck with automatic visual self-check
workspace: false
order: 10
icon: 📊
tools: office
---

# 制作 PPT / Make slides

目标：一次交付一份结构清楚、版面好看、可以直接拿去讲的 .pptx。排版、配色、字号由 create_presentation 统一处理，你专注内容和版式选择。

## 1. 先弄清三件事（信息够就直接做，不要反复追问）
- **给谁看、要达成什么**：汇报给领导要结论先行，培训要循序渐进，方案评审要讲清对比和代价。
- **页数**：用户没说时，汇报 8–12 页，简短说明 5–7 页。
- **材料**：用户上传了文件就先读（Excel / Word / PPT 用 read_document，表格统计用 query_data）。数字只用材料里的，不编造；缺数据时写成“待补充”或问用户。

## 2. 先搭故事线，再落到每一页
1. 用一句话写出整份 PPT 的核心结论。
2. 拆成 3–5 个支撑要点，作为章节（section 页）或页面标题。
3. **每页只讲一个观点**，标题直接写结论句（“缺陷率连续四个季度下降”），不要写“背景”“数据分析”这类名词标题。
4. 常用结构：封面 → 目录（6 页以上时加）→ 结论/摘要 → 分章节展开 → 下一步计划 → 结束页。

## 3. 选版式（create_presentation 的 type）
| 内容 | 用 |
| --- | --- |
| 2–4 个关键数字 | stats（大数字） |
| 趋势、对比、占比 | chart：趋势 line，比较 column/bar，构成 doughnut；右侧 insights 写 2–3 条结论 |
| 3–6 个并列点 | cards（可带 value 数字） |
| 步骤、流程 | process；有时间节点用 timeline |
| 两个方案 / 现状与目标 | comparison，verdict 写建议 |
| 明细数据 | table（≤14 行，更多放 Excel 附件） |
| 观点 + 说明 | bullets（“引导语：说明”格式，≤6 条，每条 ≤30 字），可加 takeaway 结论条 |

- 相邻页面不要连续三页用同一种版式；全篇 bullets 不超过一半。
- 演讲要点、口播内容放 notes，不要塞进页面。
- 需要插图且有 generate_image 时，可以生成配图，用 bullets 的 image 或 image 页放入。

## 4. 企业模板与素材
- 用户提到“公司模板/公司介绍/组织架构/标准页”时，先 search_slide_library 找素材页，用 {type:"library", asset_id} 原样插入。
- 用户要求“以后都用我们公司的颜色/Logo”时，用 office_brand 保存团队品牌（不必每次传 theme）。
- 主题：正式汇报 business，技术分享 tech，轻松培训 fresh，营销活动 warm，党政与节庆 red，极简风 mono。

## 5. 页数多时分批生成（避免输出过长被截断）
- 超过 8 页：第一次 create_presentation 只传前 6–8 页，之后同一 path 设 `append: true` 每次追加 4–6 页。
- 思考阶段简短一些，把输出额度留给 slides 参数。
- 收到 AGENT_TOOL_ARGS_TRUNCATED 时不要原样重试，按上面分批。

## 6. 生成后必须自查
1. create_presentation 会把带页码的总览图附给你，逐页检查：文字溢出或被截断、元素重叠、页面过空/过挤、图表是否读得懂。
2. 工具返回的“排版提醒”要处理：精简文字、拆页或换版式。
3. 只有个别页有问题时用 `patch: [{page: 8, slide: {...}}]` 只改那几页（`{page: 3, delete: true}` 删页），不要整份重传；结构要大改才整份重新生成。通常 1–2 轮即可，不要无限打磨。
4. 需要看某页细节时用 preview_office 的 pages 参数看大图。

## 7. 交付
- 回复里把工具返回的完整文件路径单独写一行（界面会显示文件卡片，点开可预览、下载）。
- 用 2–3 句话说明结构和亮点，最后提示可以调整的方向（如“需要换配色、加一页数据或改成英文版，直接告诉我”）。
- 修改：本对话生成的 PPT，个别页用 patch，整体调整（换主题、改结构）同一路径重新生成；用户上传的 PPT，先 read_document 读文字、preview_office 看样式，再生成一份新文件，并说明是按平台版式重新排版的。
