---
name: 写Word文档
name_en: Write Word documents
description: 生成排版规范的 Word 文档（方案、报告、制度、纪要、通知），带封面、目录、页码
description_en: Produce well-formatted Word documents (proposals, reports, policies, minutes) with cover, contents and page numbers
workspace: false
order: 11
icon: 📄
tools: office
---

# 写 Word 文档 / Write Word documents

目标：交付一份打开就能用的 .docx：结构清楚、格式统一、没有编造内容。用 create_document，你只写 Markdown，版式由系统统一处理。

## 1. 先定文档类型和结构
| 类型 | 推荐结构 |
| --- | --- |
| 方案 / 建议书 | 背景与目标 → 现状与问题 → 方案（可多个对比）→ 实施计划 → 资源与风险 → 结论 |
| 工作报告 / 总结 | 摘要（3–5 条结论）→ 主要工作与成果 → 数据分析 → 问题与不足 → 下一步计划 |
| 制度 / 规范 | 目的 → 适用范围 → 术语 → 职责 → 具体规定（按条款编号）→ 附则 |
| 会议纪要 | 会议信息（时间、地点、参会人）→ 议题与结论 → 待办事项表（事项、负责人、截止日期） |
| 通知 / 公告 | 事由 → 具体事项 → 要求 → 联系方式（用 style=formal） |

用户给了材料先读（read_document / query_data）。数字、人名、日期只用材料里的；缺的写“【待补充】”。

## 2. Markdown 写法
- 用 `#` 做一级章节、`##` 二级、`###` 三级；**正文不要再写一遍文档标题**（标题放 title 参数，会进封面和页眉）。
- 列表用 `-` 或 `1.`；表格用标准 Markdown 表格（数字列会自动右对齐）。
- 提示框：`> [!NOTE]`、`> [!TIP]`、`> [!WARNING]`，或普通 `>` 引用。
- 图片：`![图注](路径)`，路径用工作目录里的文件或工具返回的完整路径。
- 需要分页时单独一行写 `[分页]`。
- 段落写完整句子，不要通篇都是短句列表；每节先给结论再展开。

## 3. 参数选择
- 正式公文、制度、通知：style=formal（宋体正文 + 黑体标题）；其余默认 modern。
- 封面：有 title 就自动生成，短文档（如一页通知）设 cover=false。
- 目录：标题达到 6 个会自动生成，可用 toc 强制开关。
- 用户要求公司 Logo、页脚时，先 office_brand 查看或设置团队品牌。

长文档（超过约 3000 字）分批：先写前一两章，之后同一 path 设 `append: true` 逐章追加，避免一次输出过长被截断。

## 4. 生成后自查
create_document 会把带页码的总览图附给你：检查封面、标题层级、表格是否超宽或被挤压、有没有空白页。有问题改 Markdown 后用同一 path 重新生成。

## 5. 交付
回复里把完整文件路径单独写一行（界面会显示文件卡片，可预览、下载），再用两三句话说明文档结构和需要用户补充的地方。
