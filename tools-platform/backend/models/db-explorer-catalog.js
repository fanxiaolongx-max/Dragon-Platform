// Table documentation follows the current repositories. It describes tables in
// the explorer only; it never changes SQLite schemas or business data.
const GROUPS = {
    "sla": [
        "SLA 与指标规则",
        "SLA & Metric Rules"
    ],
    "imports": [
        "数据导入与源表",
        "Imports & Source Tables"
    ],
    "reports": [
        "报表与月报",
        "Reports & Monthly Reports"
    ],
    "auth": [
        "账号、租户与安全",
        "Accounts, Tenants & Security"
    ],
    "ai": [
        "AI 会话与智能体",
        "AI Chat & Agents"
    ],
    "knowledge": [
        "AI 知识索引",
        "AI Knowledge Index"
    ],
    "chat": [
        "聊天记录中心",
        "Chat History"
    ],
    "channels": [
        "消息渠道与催办",
        "Channels & Follow-ups"
    ],
    "datacom": [
        "数通知识库",
        "Datacom Knowledge"
    ],
    "operations": [
        "运营、激励与考勤",
        "Operations & Incentives"
    ],
    "tools": [
        "脚本与工具",
        "Scripts & Tools"
    ],
    "system": [
        "平台运行与配置",
        "Platform Runtime & Settings"
    ],
    "publish": [
        "静态发布与访问",
        "Publishing & Access"
    ],
    "surveys": [
        "问卷与需求",
        "Surveys & Requirements"
    ],
    "warehouse": [
        "仓储管理",
        "Warehouse"
    ],
    "netcare": [
        "NetCare 数仓与业务资产",
        "NetCare Data Warehouse Assets"
    ]
};
const DEFINITIONS = new Map([
    ["common_data_rep", {"category": "netcare", "description": "地区部/代表处组织维表，维护地区部与代表处层级映射字典。", "descriptionEn": "Representative office and regional hierarchy mapping dimension.", "source": "netcare/common_data_rep"}],
    ["common_data_product", {"category": "netcare", "description": "产品维表，维护产品基础信息、产品分类及EOS信息。", "descriptionEn": "Product dimension table with product families and EOS dates.", "source": "netcare/common_data_product"}],
    ["common_data_customer_rel_country_relation", {"category": "netcare", "description": "国家地区关系维表，维护国家与大区对应关系。", "descriptionEn": "Country-region mapping dimension table.", "source": "netcare/common_data_customer_rel_country_relation"}],
    ["common_data_customer_dlvy_org", {"category": "netcare", "description": "客户/交付主体维表，维护客户与交付组织对应关系。", "descriptionEn": "Customer delivery organization mapping dimension.", "source": "netcare/common_data_customer_dlvy_org"}],
    ["cs_nc_comm_customer_d_list", {"category": "netcare", "description": "大T客户维表，维护Top客户与分支客户分类。", "descriptionEn": "Top customer classification dimension table.", "source": "netcare/cs_nc_comm_customer_d_list"}],
    ["op_ioc_rfc_task_report_h_dws_0", {"category": "netcare", "description": "网络变更RFC任务汇总表(0号表)，T+1指标宽表，含变更总量、倒回数、成功率。", "descriptionEn": "RFC change task report summary DWS (slot 0), pre-aggregated success & rollback metrics.", "source": "netcare/op_ioc_rfc_task_report_h_dws_0"}],
    ["op_ioc_rfc_task_report_dtl_m_dwd", {"category": "netcare", "description": "网络变更RFC月度明细表，实时指标与下钻穿透来源。", "descriptionEn": "Monthly RFC change task details DWD table.", "source": "netcare/op_ioc_rfc_task_report_dtl_m_dwd"}],
    ["op_ioc_highrisk_commands_d_dws", {"category": "netcare", "description": "高危命令拦截统计表，按多维度汇总高危命令拦截指标。", "descriptionEn": "High-risk command interception statistics DWS table.", "source": "netcare/op_ioc_highrisk_commands_d_dws"}],
    ["op_ioc_digital_cert_2026_d_dws", {"category": "netcare", "description": "2026年数字证书统计表，按组织汇总证书总数、有效数及30天内到期数。", "descriptionEn": "Digital certificate 2026 statistics DWS table.", "source": "netcare/op_ioc_digital_cert_2026_d_dws"}],
    ["op_ioc_digital_cert_2026_d_dwd", {"category": "netcare", "description": "2026年数字证书明细表，记录数字证书实例明细(CNBG+EBG)。", "descriptionEn": "Digital certificate 2026 instance details DWD table.", "source": "netcare/op_ioc_digital_cert_2026_d_dwd"}],
    ["nc_eos_risk_urgent_product_version_dws", {"category": "netcare", "description": "重急EOS产品及高风险EOS版本统计表，月报收编完成率主表。", "descriptionEn": "Urgent EOS product and high-risk version statistics DWS table.", "source": "netcare/nc_eos_risk_urgent_product_version_dws"}],
    ["nc_eos_risk_management_dwd", {"category": "netcare", "description": "全产品&全版本&重急&高风险EOS明细表，关联湖表。", "descriptionEn": "Full product & version urgent EOS details DWD table.", "source": "netcare/nc_eos_risk_management_dwd"}],
    ["op_ioc_escalation_d_dws", {"category": "netcare", "description": "管理升级统计表，多维汇总升级总数、级别分布及7天方案提供率。", "descriptionEn": "Management escalation statistics DWS table.", "source": "netcare/op_ioc_escalation_d_dws"}],
    ["op_ioc_escalation_d_dwd", {"category": "netcare", "description": "管理升级明细表，记录管理升级任务明细(CNBG+EBG)。", "descriptionEn": "Management escalation task details DWD table.", "source": "netcare/op_ioc_escalation_d_dwd"}],
    ["nc_op_sa_sr_problem_detail_all_bg_dwd", {"category": "netcare", "description": "网上问题明细表(全BG)，记录网上问题明细，关联湖表SR单。", "descriptionEn": "Online issue SR details DWD table across all BGs.", "source": "netcare/nc_op_sa_sr_problem_detail_all_bg_dwd"}],
    ["op_ioc_incident_h_dwd", {"category": "netcare", "description": "事故明细表，记录CNBG与EBG事故单明细信息。", "descriptionEn": "Incident notification and major event details DWD table.", "source": "netcare/op_ioc_incident_h_dwd"}],
    ["op_ioc_rectify_check_d_dws", {"category": "netcare", "description": "整改统计表，按多维度汇总整改任务与超期核查指标。", "descriptionEn": "Rectification check statistics DWS table.", "source": "netcare/op_ioc_rectify_check_d_dws"}],
    ["op_ioc_license_data_stat_d_dws_0", {"category": "netcare", "description": "固定期限License统计表(0号表)，统计过期License与宽限期指标。", "descriptionEn": "Fixed-term license statistics DWS table.", "source": "netcare/op_ioc_license_data_stat_d_dws_0"}],
    ["op_ioc_saca_card_new_dws", {"category": "netcare", "description": "维护作战地图红黄牌统计表，反映运维合规与扣分情况。", "descriptionEn": "Maintenance battle map red/yellow card statistics DWS table.", "source": "netcare/op_ioc_saca_card_new_dws"}],
    ["spsa_2_access_monthly_ots_rate", {"category": "netcare", "description": "备件OTS月度达标率统计表。", "descriptionEn": "Spare parts monthly OTS compliance rate table.", "source": "netcare/spsa_2_access_monthly_ots_rate"}],
    ["sla_targets", {"category": "sla", "description": "指标目标、权重、达标条件及加分规则。", "descriptionEn": "Metric targets, weights, passing conditions and bonus rules.", "source": "backend/models/sla-targets-repository.js"}],
    ["sla_groups", {"category": "sla", "description": "指标分组名称及显示顺序。", "descriptionEn": "Metric group names and display order.", "source": "backend/models/sla-groups-repository.js"}],
    ["sla_group_items", {"category": "sla", "description": "每个指标分组包含的指标及组内排序。", "descriptionEn": "Group membership and metric order within groups.", "source": "backend/models/sla-groups-repository.js"}],
    ["sla_categories", {"category": "sla", "description": "SLA 业务类别清单。", "descriptionEn": "Available SLA business categories.", "source": "backend/models/sla-categories-repository.js"}],
    ["sla_prefs", {"category": "sla", "description": "表格列宽、显示字段、自定义指标及提取偏好。", "descriptionEn": "Table columns, custom metrics and extraction preferences.", "source": "backend/models/sla-prefs-repository.js"}],
    ["sla_rule_templates", {"category": "sla", "description": "指标提取或计算规则的文本模板。", "descriptionEn": "Text templates for metric extraction and calculation rules.", "source": "backend/models/sla-rule-templates-repository.js"}],
    ["snapshot_row_blobs", {"category": "sla", "description": "快照明细行的去重存储：按内容哈希压缩保存，快照里只留引用，相同内容只存一份。", "descriptionEn": "Deduplicated snapshot detail rows, compressed and keyed by content hash; snapshots keep only references.", "source": "backend/models/snapshot-row-store.js"}],
    ["sla_metric_rule_changes", {"category": "sla", "description": "指标规则条件值的修改记录（谁改了哪些条件、改前改后），用于按记录回退。", "descriptionEn": "Change log of metric rule condition values (who changed what, before and after), used to revert edits.", "source": "backend/models/sla-metric-rule-editor.js"}],
    ["sla_snapshots", {"category": "sla", "description": "SLA 历史快照，保存当时指标、源表与时间。", "descriptionEn": "Historical SLA snapshots with captured metrics, sources and timestamps.", "source": "backend/models/report-data-transfer-repository.js"}],
    ["sla_copied_field_stats", {"category": "sla", "description": "SLA 字段复制使用次数统计。", "descriptionEn": "Usage counts for copied SLA fields.", "source": "backend/models/sla-copied-fields-repository.js"}],
    ["import_source_batches", {"category": "imports", "description": "每次导入的批次、来源、目标月份和创建时间。", "descriptionEn": "Import batches with source, target month and creation time.", "source": "backend/models/import-source-repository.js"}],
    ["import_source_files", {"category": "imports", "description": "导入原文件、文件指纹、大小及解析状态。", "descriptionEn": "Original imported files, fingerprints, sizes and parse status.", "source": "backend/models/import-source-repository.js"}],
    ["import_source_sheets", {"category": "imports", "description": "原文件各工作表的表头、行数据与行数。", "descriptionEn": "Worksheet headers, row data and row counts.", "source": "backend/models/import-source-repository.js"}],
    ["import_source_snapshots", {"category": "imports", "description": "归档指标快照与导入批次、目标月份的关联。", "descriptionEn": "Archived metric snapshots linked to import batches and target months.", "source": "backend/models/import-source-repository.js"}],
    ["import_source_settings", {"category": "imports", "description": "是否保存原始上传文件的租户设置。", "descriptionEn": "Tenant setting controlling original file retention.", "source": "backend/models/import-source-repository.js"}],
    ["source_table_rules", {"category": "imports", "description": "按源表类型保存的数据清洗与转换规则。", "descriptionEn": "Cleaning and transformation rules by source table type.", "source": "backend/models/import-source-repository.js"}],
    ["source_category_rules", {"category": "imports", "description": "原始数据来源的业务分类与匹配规则。", "descriptionEn": "Business categories and matching rules for source data.", "source": "backend/models/source-category-repository.js"}],
    ["source_presentation_rules", {"category": "imports", "description": "源表的展示格式与修订版本。", "descriptionEn": "Source table presentation rules and revisions.", "source": "backend/models/source-presentation-repository.js"}],
    ["upload_history", {"category": "imports", "description": "文件上传历史及处理结果记录。", "descriptionEn": "File upload history and processing results.", "source": "backend/models/upload-history-repository.js"}],
    ["ai_report_example_installs", {"category": "reports", "description": "记录本租户已安装的月报示例，避免删除后重复安装。", "descriptionEn": "Monthly report examples installed for this tenant, including examples later deleted.", "source": "backend/models/ai-report-repository.js"}],
    ["ai_report_documents", {"category": "reports", "description": "AI 月报文档、报告月份、内容与编辑信息。", "descriptionEn": "AI report documents, reporting months, content and editing metadata.", "source": "backend/models/ai-report-repository.js"}],
    ["ai_bi_boards", {"category": "reports", "description": "AI BI 看板：画布大小、格子位置、提示词、配方与展示结果。", "descriptionEn": "AI BI boards: canvas size, cell positions, prompts, recipes and rendered output.", "source": "backend/models/ai-bi-repository.js"}],
    ["ai_report_images", {"category": "reports", "description": "AI 月报图库中上传或生成的图片与元数据。", "descriptionEn": "Uploaded or generated images and metadata in the AI report image library.", "source": "backend/models/ai-report-images.js"}],
    ["ai_report_image_deletions", {"category": "reports", "description": "AI 月报图库批量删除确认提案与审核状态。", "descriptionEn": "Batch deletion proposals and review state for AI report images.", "source": "backend/models/ai-report-images.js"}],
    ["ai_report_image_hidden", {"category": "reports", "description": "AI 月报图库中已被隐藏或软删除的图片记录。", "descriptionEn": "Hidden or soft-deleted image records in the AI report image library.", "source": "backend/models/ai-report-images.js"}],
    ["monthly_report_snapshots", {"category": "reports", "description": "按工具、专题和月份保存的月报历史快照。", "descriptionEn": "Monthly report snapshots by tool, topic and reporting month.", "source": "backend/models/monthly-snapshots-repository.js"}],
    ["monthly_documents", {"category": "reports", "description": "源数据月报编辑器保存的文档内容。", "descriptionEn": "Documents saved by the source-data report editor.", "source": "backend/models/import-source-repository.js"}],
    ["monthly_document_drafts", {"category": "reports", "description": "按所有者保存的月报文档工作草稿与修订。", "descriptionEn": "Owned monthly report working drafts and revisions.", "source": "backend/models/monthly-draft-repository.js"}],
    ["monthly_draft_history", {"category": "reports", "description": "已归档的月报草稿历史版本。", "descriptionEn": "Archived historical versions of monthly report drafts.", "source": "backend/models/monthly-draft-repository.js"}],
    ["monthly_default_template", {"category": "reports", "description": "月报编辑器使用的默认模板。", "descriptionEn": "Default template used by the monthly report editor.", "source": "backend/models/monthly-template-repository.js"}],
    ["monthly_component_presets", {"category": "reports", "description": "可复用的月报组件配置。", "descriptionEn": "Reusable monthly report component presets.", "source": "backend/models/import-source-repository.js"}],
    ["monthly_data_format_presets", {"category": "reports", "description": "月报数据格式与清洗配置预设。", "descriptionEn": "Report data-formatting and cleaning presets.", "source": "backend/models/import-source-repository.js"}],
    ["monthly_mapping_presets", {"category": "reports", "description": "源数据字段与月报内容的映射预设。", "descriptionEn": "Source-field to report-content mapping presets.", "source": "backend/models/import-source-repository.js"}],
    ["monthly_logos", {"category": "reports", "description": "月报可选的 LOGO 图片及名称。", "descriptionEn": "Logo images and names available to reports.", "source": "backend/models/import-source-repository.js"}],
    ["reportsnapshots", {"category": "reports", "description": "报表入库历史、月份与当时保存的总分和原始数据。", "descriptionEn": "Stored report snapshots with month, historical score and original data.", "source": "backend/models/report-data-transfer-repository.js"}],
    ["reportcategoryscores", {"category": "reports", "description": "每期报表各类别的基础分、人工调整分与最终分。", "descriptionEn": "Base, manual adjustment and final scores by snapshot and category.", "source": "backend/models/report-data-transfer-repository.js"}],
    ["reportmetricdata", {"category": "reports", "description": "每期报表的指标目标、原始值、权重和计算得分。", "descriptionEn": "Snapshot metric targets, raw values, weights and calculated scores.", "source": "backend/models/report-data-transfer-repository.js"}],
    ["platformconfig", {"category": "reports", "description": "平台与页面配置（含一键催办WeLink高级分发策略/名单/群组映射、月报标题、大屏等配置）。", "descriptionEn": "Platform and page configuration entries (including Welink expedited distribution policies, monthly report titles, big screen configs).", "source": "backend/routes/db.js"}],
    ["bigscreenowners", {"category": "reports", "description": "大屏各业务维度的责任人配置。", "descriptionEn": "Owner assignments used by the reporting big screen.", "source": "backend/routes/db.js"}],
    ["slide_design_projects", {"category": "reports", "description": "胶片设计项目及保存的设计内容。", "descriptionEn": "Slide design projects and saved design content.", "source": "backend/models/slide-design-repository.js"}],
    ["slide_library_assets", {"category": "reports", "description": "胶片设计器的可复用素材库。", "descriptionEn": "Reusable slide-designer library assets.", "source": "backend/models/slide-design-repository.js"}],
    ["topic_snapshots", {"category": "reports", "description": "专题工具保存的历史业务快照。", "descriptionEn": "Historical business snapshots saved by topic tools.", "source": "backend/models/topic-snapshots-repository.js"}],
    ["topic_settings", {"category": "reports", "description": "专题工具的配置与偏好。", "descriptionEn": "Topic tool configuration and preferences.", "source": "backend/models/topic-snapshots-repository.js"}],
    ["auth_users", {"category": "auth", "description": "平台账号、角色与密码哈希。", "descriptionEn": "Platform accounts, roles and password hashes.", "source": "backend/models/auth-users-repository.js"}],
    ["auth_sessions", {"category": "auth", "description": "登录会话及有效期，供鉴权使用。", "descriptionEn": "Login sessions and expiry used for authentication.", "source": "backend/models/auth-sessions-repository.js"}],
    ["vault_logins", {"category": "auth", "description": "保险箱：各账号自己保存的网站登录凭据（密码为加密密文），独立存放在 data/vault，数据库浏览不可见。", "descriptionEn": "Vault: each account's own website logins (passwords stored encrypted), kept in data/vault outside the database explorer.", "source": "backend/models/password-vault.js"}],
    ["vault_secrets", {"category": "auth", "description": "保险箱：各账号自己保存的通用密钥与环境变量（密文存储），独立存放在 data/vault，数据库浏览不可见。", "descriptionEn": "Vault: each account's own secret keys and environment variables (stored encrypted), kept in data/vault outside the database explorer.", "source": "backend/models/password-vault.js"}],
    ["vault_sites", {"category": "auth", "description": "保险箱：各账号设置为不保存密码的站点。", "descriptionEn": "Vault: sites each account chose never to save passwords for.", "source": "backend/models/password-vault.js"}],
    ["tenants", {"category": "auth", "description": "租户注册、状态与管理信息。", "descriptionEn": "Tenant registration, status and management metadata.", "source": "backend/models/tenants-repository.js"}],
    ["auth_login_attempts", {"category": "auth", "description": "登录尝试与认证安全监测记录。", "descriptionEn": "Login attempts used by authentication security monitoring.", "source": "backend/models/auth-security-monitor.js"}],
    ["auth_security_alert_state", {"category": "auth", "description": "登录安全告警状态及告警去重信息。", "descriptionEn": "Authentication security alert state and deduplication.", "source": "backend/models/auth-security-monitor.js"}],
    ["auth_security_locks", {"category": "auth", "description": "账号或来源的安全锁定状态。", "descriptionEn": "Security lock state for accounts or request sources.", "source": "backend/models/auth-security-monitor.js"}],
    ["desktop_license_requests", {"category": "auth", "description": "桌面授权申请与处理状态。", "descriptionEn": "Desktop license requests and processing status.", "source": "backend/models/desktop-license-requests-repository.js"}],
    ["platform_audit_log", {"category": "auth", "description": "平台全局审计日志，记录登录、账号增删与超级管理员进出团队。", "descriptionEn": "Platform audit log recording logins, account changes and superadmin tenant access.", "source": "backend/models/platform-audit-repository.js"}],
    ["shared_conversations", {"category": "ai", "description": "共享对话登记：发起者、原对话、标题、共享链接令牌与状态（平台控制库）。", "descriptionEn": "Shared conversation registry: owner, origin conversation, title, link token and status (control database).", "source": "backend/models/shared-conversations.js"}],
    ["shared_conversation_members", {"category": "ai", "description": "共享对话成员：邀请状态、各成员在自己团队里的本地对话与同步进度。", "descriptionEn": "Shared conversation members: invite status, each member's local conversation in their own team and sync progress.", "source": "backend/models/shared-conversations.js"}],
    ["shared_conversation_messages", {"category": "ai", "description": "共享对话的中转消息：成员推送的提问与回答，按序号供其他成员拉取。", "descriptionEn": "Shared conversation relay messages pushed by members and pulled by the others in sequence.", "source": "backend/models/shared-conversations.js"}],
    ["shared_conversation_files", {"category": "ai", "description": "共享对话引用的文件登记，记录原始路径、来源设备和文件元数据，供成员按需访问。", "descriptionEn": "Registry of files referenced by shared conversations, including original paths, source devices and metadata for on-demand member access.", "source": "backend/models/shared-conversations.js"}],
    ["shared_conversation_pushed", {"category": "ai", "description": "已推送到中转的本地消息记录，保证重复同步不产生重复消息。", "descriptionEn": "Local messages already pushed to the relay, so repeated syncs never duplicate messages.", "source": "backend/models/shared-conversations.js"}],
    ["shared_conversation_skill_grants", {"category": "ai", "description": "共享对话私有技能审批：记录缺失 Skill 的申请、归属人审批状态与技能快照。", "descriptionEn": "Shared conversation private skill grant requests, approver decisions and approved snapshots.", "source": "backend/models/shared-conversations.js"}],
    ["shared_conversation_skill_members", {"category": "ai", "description": "共享对话技能导入记录：记录获批技能在各成员空间中安装 ID 及冲突别名策略。", "descriptionEn": "Per-member installation mapping and conflict alias metadata for approved shared-conversation skills.", "source": "backend/models/shared-conversations.js"}],
    ["share_groups", {"category": "ai", "description": "账号自建的常用共享群组（成员账号列表）。", "descriptionEn": "Saved sharing groups created by each account (member account lists).", "source": "backend/models/shared-conversations.js"}],
    ["share_recent", {"category": "ai", "description": "共享对象的最近使用记录，用于共享面板的智能提示。", "descriptionEn": "Recently used sharing targets, powering suggestions in the share dialog.", "source": "backend/models/shared-conversations.js"}],
    ["lan_node", {"category": "ai", "description": "桌面版内网直连共享的本机节点元数据（持久化 peer_id 等）。", "descriptionEn": "Local node metadata (such as persistent peer_id) for desktop intranet direct sharing.", "source": "backend/models/lan-share.js"}],
    ["lan_shares", {"category": "ai", "description": "桌面版内网直连共享会话登记：角色、状态、主机地址与选举任期、链接令牌及同步游标。", "descriptionEn": "Desktop intranet direct-share sessions: role, status, host URL and election term, link token, and sync cursors.", "source": "backend/models/lan-share.js"}],
    ["lan_share_members", {"category": "ai", "description": "桌面版内网直连共享的远端成员列表：节点地址、鉴权密钥哈希、加入顺序与心跳时间。", "descriptionEn": "Remote peer members in desktop intranet direct shares: peer URL, auth key hash, join order, and heartbeat timestamps.", "source": "backend/models/lan-share.js"}],
    ["shared_conversation_comments", {"category": "ai", "description": "共享对话评论：按消息指纹挂载的整条消息评论与选中文字评论，所有成员可见；内网直连共享时在电脑之间同步。", "descriptionEn": "Shared conversation comments on whole messages or selected text, anchored by message fingerprint, visible to all members and synced between PCs in intranet direct shares.", "source": "backend/models/shared-comments.js"}],
    ["lan_share_log", {"category": "ai", "description": "桌面版内网直连共享的消息来源与本地中转序号映射，用于去重及导出时还原原始来源。", "descriptionEn": "Mapping between global message origins and local relay sequences in desktop intranet direct shares for deduplication and origin restoration.", "source": "backend/models/lan-share.js"}],
    ["conversation_list_preferences", {"category":"ai","description":"当前租户内各账号的对话置顶、归档、隐藏及显示名称。","descriptionEn":"Per-account conversation pins, archives, hidden entries and display names within the tenant.","source":"backend/models/conversation-list-repository.js"}],
    ["ai_chat_sessions", {"category": "ai", "description": "平台 AI 助手的会话配置与会话信息。", "descriptionEn": "Platform AI assistant sessions and configuration.", "source": "backend/models/ai-chat-repository.js"}],
    ["hosted_adc_sessions", {"category": "ai", "description": "托管应用 ADC 助手的会话、所有者、应用标识、消息上下文与模型选择，按租户、账号及应用隔离。", "descriptionEn": "Hosted-app ADC assistant sessions, owners, app identifiers, message context and model choices, isolated by tenant, account and app.", "source": "backend/models/hosted-apps/adc-bridge.js"}],
    ["ai_chat_messages", {"category": "ai", "description": "平台 AI 助手会话中的消息记录。", "descriptionEn": "Messages in platform AI assistant sessions.", "source": "backend/models/ai-chat-repository.js"}],
    ["ai_question_suggestions", {"category": "ai", "description": "AI 助手推荐或维护的提问建议。", "descriptionEn": "Suggested questions maintained for the AI assistant.", "source": "backend/models/ai-chat-repository.js"}],
    ["dragon_claw_schedules", {"category": "ai", "description": "Dragon Claw 定时指令的所有者、执行规则、关联会话及运行结果。", "descriptionEn": "Owners, execution rules, linked sessions and run results for Dragon Claw scheduled instructions.", "source": "backend/models/dragon-claw-schedules.js"}],
    ["dragon_tac_jobs", {"category": "ai", "description": "DragonTAC 网页分析升级请求、发起人与原会话、明确确认状态、成员报告及回传结果。", "descriptionEn": "DragonTAC webpage escalation requests, original requesters and conversations, explicit approvals, agent reports and delivery results.", "source": "backend/models/dragon-tac/repository.js"}],
    ["ai_usage_daily", {"category": "ai", "description": "按日汇总的 AI 调用用量。", "descriptionEn": "Daily aggregated AI usage.", "source": "backend/models/ai-usage-repository.js"}],
    ["ai_usage_daily_models", {"category": "ai", "description": "按日及模型统计的 AI 用量。", "descriptionEn": "Daily AI usage broken down by model.", "source": "backend/models/ai-usage-repository.js"}],
    ["agent_session_transcripts", {"category": "ai", "description": "智能体工具调用与会话转录。", "descriptionEn": "Agent tool-call and session transcripts.", "source": "backend/models/agent-transcript-repository.js"}],
    ["agent_session_owners", {"category": "ai", "description": "智能体会话与所有者的对应关系。", "descriptionEn": "Ownership assignments for agent sessions.", "source": "backend/models/agent-transcript-repository.js"}],
    ["agent_tool_usage", {"category": "ai", "description": "Dragon Claw 各工具的调用次数、失败次数与最近使用时间（工具清单显示）。", "descriptionEn": "Dragon Claw per-tool call and failure counts and last use, shown in the tool catalog.", "source": "backend/models/agent-tool-usage.js"}],
    ["gallery_categories", {"category": "tools", "description": "图屿图库的分类（工作海报、餐厅菜单、灵感收藏等）。", "descriptionEn": "Picture Island gallery categories (posters, menus, inspiration and so on).", "source": "backend/models/gallery-repository.js"}],
    ["gallery_albums", {"category": "tools", "description": "图屿图库的相册分组与创建时间。", "descriptionEn": "Picture Island gallery albums and creation timestamps.", "source": "backend/models/gallery-repository.js"}],
    ["gallery_items", {"category": "tools", "description": "图屿图库的图片条目：标题、分类、标签、备注、收藏与归档状态。", "descriptionEn": "Picture Island gallery items: title, category, tags, note, favorite and archive state.", "source": "backend/models/gallery-repository.js"}],
    ["gallery_versions", {"category": "tools", "description": "图屿每张图片的版本：原图、缩略图、预览图与 AI 整理结果。", "descriptionEn": "Picture Island image versions: original, thumbnail, preview and AI organizing results.", "source": "backend/models/gallery-repository.js"}],
    ["gallery_example_versions", {"category": "tools", "description": "图屿内置示例图片的初始化登记回执，防止删除后重启重复导入。", "descriptionEn": "Installation receipts for built-in Picture Island example images so deleted examples are not re-seeded on startup.", "source": "backend/models/gallery-examples.js"}],
    ["agent_memories", {"category": "ai", "description": "Dragon Claw 长期记忆：各账号让智能体记住的偏好与约定（跨对话生效）。", "descriptionEn": "Dragon Claw long-term memory: preferences and conventions each account asked the agent to remember across chats.", "source": "backend/models/agent-memory-repository.js"}],
    ["agent_session_turns", {"category": "ai", "description": "智能体会话各轮次的执行状态与信息。", "descriptionEn": "Execution state and metadata for individual agent turns.", "source": "backend/models/agent-transcript-repository.js"}],
    ["agent_change_snapshots", {"category": "ai", "description": "智能体修改文件前后的变更快照。", "descriptionEn": "Snapshots of file changes made by agents.", "source": "backend/models/agent-change-repository.js"}],
    ["ai_tool_guides", {"category": "ai", "description": "模型生成的平台工具使用说明（摘要、适用场景、操作步骤、工作原理），供智能体找工具和回答用法。", "descriptionEn": "Model-written user guides for platform tools (summary, when to use, steps, how it works) used by the agent to find tools and explain usage.", "source": "backend/models/platform-tool-guides.js"}],
    ["agent_turn_checkpoints", {"category": "ai", "description": "智能体每一轮改文件前的检查点，用于回退到某一轮之前。", "descriptionEn": "Per-turn checkpoints of files before an agent changed them, used to rewind to before a turn.", "source": "backend/models/agent-change-repository.js"}],
    ["agent_inbox_settings", {"category": "ai", "description": "「需要你」审批收件箱的频道通知设置（超时延迟与推送目标），按账号隔离。", "descriptionEn": "Per-account channel notification settings (timeout delay and push targets) for the agent approval inbox.", "source": "backend/models/agent-approval-inbox.js"}],
    ["agent_skills", {"category": "ai", "description": "平台智能体可使用的技能定义。", "descriptionEn": "Skill definitions available to platform agents.", "source": "backend/models/agent-skills-store.js"}],
    ["agent_skill_overrides", {"category": "ai", "description": "对内置智能体技能的覆盖配置。", "descriptionEn": "Overrides for built-in agent skill definitions.", "source": "backend/models/agent-skills-store.js"}],
    ["agent_skill_backups", {"category": "ai", "description": "智能体技能的历史修改与备份快照。", "descriptionEn": "Historical snapshots and backups of agent skills.", "source": "backend/models/agent-skills-store.js"}],
    ["ai_knowledge_documents", {"category": "knowledge", "description": "已索引文档的路径、内容指纹和索引时间。", "descriptionEn": "Indexed document paths, content hashes and indexing times.", "source": "backend/models/ai-knowledge-service.js"}],
    ["ai_knowledge_chunks", {"category": "knowledge", "description": "AI 检索使用的文档分块、行号与检索文本。", "descriptionEn": "Document chunks, source lines and searchable text for AI retrieval.", "source": "backend/models/ai-knowledge-service.js"}],
    ["ai_knowledge_meta", {"category": "knowledge", "description": "知识索引的状态及辅助元数据。", "descriptionEn": "Knowledge index state and supporting metadata.", "source": "backend/models/ai-knowledge-service.js"}],
    ["chat_sources", {"category": "chat", "description": "导入聊天记录的文件或其他来源信息。", "descriptionEn": "Files and other sources of imported chat history.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_conversations", {"category": "chat", "description": "聊天记录中心的会话清单与会话信息。", "descriptionEn": "Conversation inventory and metadata in Chat History.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_messages", {"category": "chat", "description": "导入聊天会话的消息正文及时间等信息。", "descriptionEn": "Imported chat messages with message content and timestamps.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_user_settings", {"category": "chat", "description": "聊天记录中心的用户级显示与使用偏好。", "descriptionEn": "User-level Chat History preferences.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_user_states", {"category": "chat", "description": "聊天记录中心保存的用户界面状态。", "descriptionEn": "Persisted Chat History user interface state.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_group_preferences", {"category": "chat", "description": "聊天群组的显示或分析偏好。", "descriptionEn": "Per-group display and analysis preferences.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_analytics_state", {"category": "chat", "description": "聊天分析任务的执行状态。", "descriptionEn": "Execution state of chat analytics tasks.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_analytics_cache", {"category": "chat", "description": "聊天分析结果缓存。", "descriptionEn": "Cached results of chat analytics.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_favorites", {"category": "chat", "description": "用户收藏的聊天消息或内容。", "descriptionEn": "User favorites from chat content.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_person_directory", {"category": "chat", "description": "聊天参与人员目录与身份信息。", "descriptionEn": "Directory and identity metadata for chat participants.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_parser_exclusion_rules", {"category": "chat", "description": "聊天文件解析时使用的排除规则。", "descriptionEn": "Exclusion rules used while parsing imported chat files.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_sync_cursors", {"category": "chat", "description": "聊天记录增量同步游标，记录各来源已导入的消息或时间进度。", "descriptionEn": "Incremental chat history sync cursors recording per-source import progress.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_sync_meta", {"category": "chat", "description": "聊天记录增量同步的辅助状态与元数据配置。", "descriptionEn": "Metadata and status settings for incremental chat history sync.", "source": "backend/models/chat-history-repository.js"}],
    ["chat_messages_fts", {"category": "chat", "description": "聊天消息全文检索的虚拟索引表。", "descriptionEn": "Virtual full-text search index for chat messages.", "source": "backend/models/chat-history-repository.js"}],
    ["channel_sessions", {"category": "channels", "description": "外部消息渠道的连接会话与状态。", "descriptionEn": "Connection sessions and state for external messaging channels.", "source": "backend/models/channels/channel-targets-repository.js"}],
    ["channel_targets", {"category": "channels", "description": "消息发送目标、联系人或群组的配置。", "descriptionEn": "Configuration for message targets, contacts and groups.", "source": "backend/models/channels/channel-targets-repository.js"}],
    ["channel_messages", {"category": "channels", "description": "渠道消息的收发记录与处理状态。", "descriptionEn": "Channel message delivery history and processing state.", "source": "backend/models/channels/channel-targets-repository.js"}],
    ["channel_followups", {"category": "channels", "description": "催办任务的目标、进度与计划。", "descriptionEn": "Follow-up task targets, progress and schedules.", "source": "backend/models/channels/channel-followups-repository.js"}],
    ["channel_followup_events", {"category": "channels", "description": "催办任务的事件与执行历史。", "descriptionEn": "Events and execution history for follow-up tasks.", "source": "backend/models/channels/channel-followups-repository.js"}],
    ["channel_conversation_segments", {"category": "channels", "description": "渠道会话中用于跟进分析的消息分段。", "descriptionEn": "Channel conversation segments used for follow-up analysis.", "source": "backend/models/channels/channel-followups-repository.js"}],
    ["dh_table_notes", {"category": "channels", "description": "数字人基座 NetCare 表目录的人工标注：中文名、模块、口径说明、时间/区域字段与核对状态。", "descriptionEn": "Admin notes for the digital human NetCare table catalog: labels, modules, definitions, time/region fields and review state.", "source": "backend/models/digital-human/table-catalog.js"}],
    ["ops_groups", {"category": "channels", "description": "自动化运营的运营群组：群画像与互动人设。", "descriptionEn": "Ops groups for automated operations: profile and interaction persona.", "source": "backend/models/channels/ops-repository.js"}],
    ["ops_plans", {"category": "channels", "description": "运营计划：推送对象、内容提示词或模板、素材与定时规则。", "descriptionEn": "Ops plans: targets, prompt or template, sources and schedule.", "source": "backend/models/channels/ops-repository.js"}],
    ["ops_runs", {"category": "channels", "description": "运营内容的生成、草稿与推送记录。", "descriptionEn": "Generated ops content, drafts and push history.", "source": "backend/models/channels/ops-repository.js"}],
    ["dk_meta", {"category": "datacom", "description": "数通知识库版本和辅助元数据。", "descriptionEn": "Datacom knowledge version and supporting metadata.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_domains", {"category": "datacom", "description": "数通知识库的领域分类。", "descriptionEn": "Domains in the Datacom knowledge base.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_categories", {"category": "datacom", "description": "数通知识库的文章类别。", "descriptionEn": "Article categories in the Datacom knowledge base.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_articles", {"category": "datacom", "description": "数通知识库文章正文、属性与修订版本。", "descriptionEn": "Datacom article content, attributes and revisions.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_outline", {"category": "datacom", "description": "数通知识库的知识大纲。", "descriptionEn": "Knowledge outlines for Datacom articles.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_article_revisions", {"category": "datacom", "description": "数通知识文章的历史修订。", "descriptionEn": "Historical revisions of Datacom knowledge articles.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_preferences", {"category": "datacom", "description": "数通知识库界面与内容偏好。", "descriptionEn": "Datacom knowledge interface and content preferences.", "source": "backend/models/datacom-knowledge-repository.js"}],
    ["dk_annotations", {"category": "datacom", "description": "数通知识学习过程中的批注与 AI 说明。", "descriptionEn": "Annotations and AI notes for Datacom learning.", "source": "backend/models/datacom-knowledge-ai.js"}],
    ["meeting_attendance_snapshots", {"category": "operations", "description": "会议考勤工具保存的统计快照。", "descriptionEn": "Statistical snapshots from the meeting attendance tool.", "source": "backend/models/meeting-snapshots-repository.js"}],
    ["operation_incentive_snapshots", {"category": "operations", "description": "操作激励工具保存的统计快照。", "descriptionEn": "Statistical snapshots from the operation incentive tool.", "source": "backend/models/operation-incentive-snapshots-repository.js"}],
    ["department_reward_penalty_items", {"category": "operations", "description": "部门奖惩、负向事件及其处理记录。", "descriptionEn": "Department reward, penalty and negative-event records.", "source": "backend/models/department-reward-penalty-repository.js"}],
    ["department_reward_penalty_audit", {"category": "operations", "description": "部门奖惩记录的操作审计。", "descriptionEn": "Change audit for department reward and penalty records.", "source": "backend/models/department-reward-penalty-repository.js"}],
    ["department_reward_penalty_security", {"category": "operations", "description": "奖惩工具的安全配置。", "descriptionEn": "Security configuration for the reward and penalty tool.", "source": "backend/models/department-reward-penalty-repository.js"}],
    ["reward_program_rules", {"category": "operations", "description": "正向激励申报规则。", "descriptionEn": "Rules for positive incentive applications.", "source": "backend/models/reward-program-repository.js"}],
    ["reward_program_applications", {"category": "operations", "description": "正向激励申报及审批信息。", "descriptionEn": "Positive incentive applications and review metadata.", "source": "backend/models/reward-program-repository.js"}],
    ["reward_program_events", {"category": "operations", "description": "激励申报处理过程中的事件历史。", "descriptionEn": "Event history during incentive application processing.", "source": "backend/models/reward-program-repository.js"}],
    ["reward_program_objections", {"category": "operations", "description": "激励申报的异议与反馈。", "descriptionEn": "Objections and feedback on incentive applications.", "source": "backend/models/reward-program-repository.js"}],
    ["duty_rosters", {"category": "operations", "description": "值班排班与相关设置。", "descriptionEn": "Duty rosters and related settings.", "source": "backend/models/duty-roster-repository.js"}],
    ["frt_snapshots", {"category": "operations", "description": "FRT 工具保存的业务快照。", "descriptionEn": "Business snapshots saved by the FRT tool.", "source": "backend/models/frt-snapshots-repository.js"}],
    ["praudit_configs", {"category": "operations", "description": "PR 审计工具的规则及配置。", "descriptionEn": "Rules and configuration for the PR audit tool.", "source": "backend/models/praudit-configs-repository.js"}],
    ["product_scope_dataset", {"category": "operations", "description": "产品范围工具保存的产品数据集。", "descriptionEn": "Product dataset used by the product scope tool.", "source": "backend/models/product-scope-repository.js"}],
    ["uiv_scripts", {"category": "tools", "description": "UIVF12 脚本仓库中的脚本及属性。", "descriptionEn": "Scripts and metadata in the UIVF12 repository.", "source": "backend/models/uiv-scripts-repository.js"}],
    ["uiv_categories", {"category": "tools", "description": "UIVF12 脚本类别与排序。", "descriptionEn": "UIVF12 script categories and ordering.", "source": "backend/models/uiv-categories-repository.js"}],
    ["f12_script_presets", {"category": "tools", "description": "F12 脚本配置预设。", "descriptionEn": "F12 script configuration presets.", "source": "backend/models/f12-script-presets-repository.js"}],
    ["custom_tools", {"category": "tools", "description": "自定义和内置工具的安装注册信息。", "descriptionEn": "Installation registry for custom and built-in tools.", "source": "backend/models/custom-tools-repository.js"}],
    ["temp_tool_tokens", {"category": "tools", "description": "单工具限时免密访问令牌的 SHA-256 哈希、权限范围与吊销记录。", "descriptionEn": "SHA-256 hashes, scopes, and revocation records for single-tool temporary passwordless access links.", "source": "backend/models/temp-tool-tokens-repository.js"}],
    ["custom_tools_snapshots", {"category": "tools", "description": "自定义工具保存的业务快照。", "descriptionEn": "Business snapshots saved by custom tools.", "source": "backend/models/custom-tools-snapshots-repository.js"}],
    ["tool_market_settings", {"category": "tools", "description": "多源工具市场的配置。", "descriptionEn": "Configuration for multi-source tool marketplaces.", "source": "backend/models/custom-tools-market-service.js"}],
    ["python_scripts", {"category": "tools", "description": "平台保存的 Python 脚本及元数据。", "descriptionEn": "Python scripts and metadata stored on the platform.", "source": "backend/models/python-script-repository.js"}],
    ["python_script_versions", {"category": "tools", "description": "Python 脚本的历史版本。", "descriptionEn": "Historical versions of Python scripts.", "source": "backend/models/python-script-repository.js"}],
    ["audit_log", {"category": "system", "description": "平台业务操作的审计日志。", "descriptionEn": "Audit log for platform business operations.", "source": "backend/models/audit-log-repository.js"}],
    ["alert_center_events", {"category": "system", "description": "告警中心的告警事件与处理状态。", "descriptionEn": "Alert Center events and handling state.", "source": "backend/models/alert-center-repository.js"}],
    ["service_status_daily", {"category": "system", "description": "接口或服务按日汇总的请求与耗时指标。", "descriptionEn": "Daily request and latency metrics by service or endpoint.", "source": "backend/models/service-status-repository.js"}],
    ["service_status_failures", {"category": "system", "description": "失败接口请求的诊断记录。", "descriptionEn": "Diagnostic records for failed service requests.", "source": "backend/models/service-status-repository.js"}],
    ["service_runtime_logs", {"category": "system", "description": "平台服务运行日志。", "descriptionEn": "Platform service runtime logs.", "source": "backend/models/service-status-repository.js"}],
    ["config_fingerprints", {"category": "system", "description": "配置指纹，用于识别业务配置变化。", "descriptionEn": "Configuration fingerprints used to detect business setting changes.", "source": "backend/models/config-change-monitor.js"}],
    ["sys_dictionaries", {"category": "system", "description": "平台翻译等字典键值。", "descriptionEn": "Platform translation and other dictionary entries.", "source": "backend/models/sla-prefs-repository.js"}],
    ["sys_kv_store", {"category": "system", "description": "按分类保存的通用平台配置键值。", "descriptionEn": "Generic platform configuration entries organized by category.", "source": "backend/models/kv-store.js"}],
    ["platform_usage_daily", {"category": "system", "description": "平台工具打开量等每日使用统计。", "descriptionEn": "Daily platform usage counts such as tool opens.", "source": "backend/models/platform-metrics-repository.js"}],
    ["platform_promotion_clicks", {"category": "system", "description": "首页推广内容的点击记录。", "descriptionEn": "Click records for homepage promotional content.", "source": "backend/models/platform-promotion-clicks-repository.js"}],
    ["recent_nav_tools", {"category": "system", "description": "用户最近访问的工具与导航记录。", "descriptionEn": "Recent tool visits and navigation history.", "source": "backend/models/recent-nav-repository.js"}],
    ["favorite_nav_tools", {"category": "system", "description": "用户收藏的工具及拖动后的收藏顺序。", "descriptionEn": "Each user's favorite tools and their drag-and-drop order.", "source": "backend/models/favorite-nav-repository.js"}],
    ["desktop_agent_host_bindings", {"category": "system", "description": "本机桌面 Agent 与平台账号、租户的控制面绑定。", "descriptionEn": "Control-plane binding of a desktop host to one platform account and tenant.", "source": "backend/models/desktop-agents/binding.js"}],
    ["desktop_agent_titles", {"category":"ai","description":"桌面 Agent 会话的模型精简标题缓存（按原标题校验，原标题变化后重新生成）。","descriptionEn":"Cache of model-shortened titles for desktop agent sessions, keyed to the original title so a changed title is regenerated.","source":"backend/models/ai-title-generator.js"}],
    ["desktop_agent_discussions", {"category":"ai","description":"同一 DragonClaw 对话绑定的桌面 Agent、讨论方式与轮询位置。","descriptionEn":"Native desktop members, discussion mode and round-robin cursor for one DragonClaw conversation.","source":"backend/models/desktop-agents/discussion.js"}],
    ["desktop_agent_discussion_runs", {"category":"ai","description":"桌面 Agent 讨论请求、成员回执和有界执行状态。","descriptionEn":"Bounded native-agent discussion requests, member receipts and execution state.","source":"backend/models/desktop-agents/discussion.js"}],
    ["desktop_agent_settings", {"category": "ai", "description": "当前租户的桌面会话连接、同步和发送设置。", "descriptionEn": "Tenant desktop conversation connection, synchronization and sending settings.", "source": "backend/models/desktop-agents/repository.js"}],
    ["desktop_agent_catalogs", {"category": "ai", "description": "本地原生桌面 Agent（Claude、Antigravity 等）支持的模型列表缓存。", "descriptionEn": "Cached model catalogs read from native desktop agent applications.", "source": "backend/models/desktop-agents/repository.js"}],
    ["desktop_agent_models", {"category": "ai", "description": "按租户、连接器和桌面会话记录的最后选定模型。", "descriptionEn": "Last selected model recorded per tenant, desktop connector and session.", "source": "backend/models/desktop-agents/repository.js"}],
    ["desktop_agent_request_timings", {"category": "ai", "description": "当前租户按绑定账号与原生请求关联的桌面 Agent 计时及 Token 统计，不保存提示词、响应正文或凭据。", "descriptionEn": "Tenant desktop Agent request timing and token counters scoped to the bound account, without prompts, response contents or credentials.", "source": "backend/models/desktop-agents/telemetry.js"}],
    ["desktop_agent_deliveries", {"category": "ai", "description": "桌面消息请求编号、原会话和投递回执，不保存消息正文。", "descriptionEn": "Desktop message request IDs, target sessions and delivery receipts without message bodies.", "source": "backend/models/desktop-agents/repository.js"}],
    ["desktop_pet_quota_samples", {"category": "system", "description": "桌面宠物展示的额度或用量历史采样。", "descriptionEn": "Historical usage or quota samples used by the desktop pet.", "source": "backend/models/pet-quota-history-repository.js"}],
    ["desktop_pet_quota_details", {"category": "system", "description": "桌面宠物展示的额度余额与附加用量明细采样。", "descriptionEn": "Historical quota balance and extra usage detail samples used by the desktop pet.", "source": "backend/models/pet-quota-history-repository.js"}],
    ["desktop_pet_stories", {"category": "system", "description": "桌面宠物展示的故事内容。", "descriptionEn": "Story content displayed by the desktop pet.", "source": "backend/models/pet-stories-repository.js"}],
    ["snapshot_publish_settings", {"category": "publish", "description": "静态快照发布目标、加密与定时发布设置。", "descriptionEn": "Static snapshot publishing targets, encryption and scheduling settings.", "source": "backend/models/snapshot-publish-service.js"}],
    ["snapshot_tool_settings", {"category": "publish", "description": "按工具保存的静态发布配置。", "descriptionEn": "Per-tool static publishing configuration.", "source": "backend/models/snapshot-publish-service.js"}],
    ["snapshot_publish_jobs", {"category": "publish", "description": "静态快照发布任务及进度、日志和产物信息。", "descriptionEn": "Snapshot publishing jobs, progress, logs and output metadata.", "source": "backend/models/snapshot-publish-service.js"}],
    ["snapshot_portal_keys", {"category": "publish", "description": "静态快照门户的访问密钥配置。", "descriptionEn": "Access key configuration for snapshot portals.", "source": "backend/models/snapshot-portal-security.js"}],
    ["survey_templates", {"category": "surveys", "description": "问卷模板、题目及配置。", "descriptionEn": "Survey templates, questions and settings.", "source": "backend/models/survey-repository.js"}],
    ["survey_submissions", {"category": "surveys", "description": "已提交的问卷回答与提交信息。", "descriptionEn": "Submitted survey responses and submission metadata.", "source": "backend/models/survey-repository.js"}],
    ["requirements", {"category": "surveys", "description": "需求广场中的需求内容、状态与负责人。", "descriptionEn": "Requirements with content, workflow state and assignees.", "source": "backend/routes/requirements.js"}],
    ["requirementimports", {"category": "surveys", "description": "记录已迁移到需求广场的历史需求。", "descriptionEn": "Tracks legacy requirements migrated to the public board.", "source": "backend/models/requirements-board.js"}],
    ["requirementlogs", {"category": "surveys", "description": "需求状态流转、备注与操作历史。", "descriptionEn": "Requirement state transitions, notes and operation history.", "source": "backend/routes/requirements.js"}],
    ["requirementfiles", {"category": "surveys", "description": "需求和意见反馈的附件（如对话研发日志），仅提交人和超级管理员可下载。", "descriptionEn": "Attachments on requests and feedback (such as chat developer logs); only the submitter and super admins can download them.", "source": "backend/routes/requirements.js"}],
    ["requirementupdatefiles", {"category": "surveys", "description": "需求广场中工具、技能与插件更新申请的附件文件数据。", "descriptionEn": "Attachment files submitted for catalog update reviews in the requirements board.", "source": "backend/routes/requirements.js"}],
    ["warehouse_state", {"category": "warehouse", "description": "仓储工具保存的仓储业务状态与修订。", "descriptionEn": "Persisted warehouse business state and revision.", "source": "backend/models/ezscan-warehouse-repository.js"}],
]);

function describeTable(name) {
    const key = String(name).toLowerCase();
    let definition = DEFINITIONS.get(key);
    if (!definition && /^chat_messages_fts_/.test(key)) definition = {
        category: 'chat', description: '聊天全文检索的 SQLite 内部辅助表，由全文索引自动维护。',
        descriptionEn: 'SQLite full-text search shadow table maintained by the chat search index.', source: 'backend/models/chat-history-repository.js'
    };
    if (!definition && /^(?:ibms_report_|eos_task_management_)/.test(key)) definition = {
        category: 'reports', description: 'IBMS 历史报表宽表与外部基线归档表。',
        descriptionEn: 'Legacy IBMS report aggregate and baseline archive table.', source: 'backend/models/report-db.js'
    };
    if (!definition && /^(?:op_ioc_rfc_|task_report_|nu_qu_nc_portray_|t_report_)/.test(key)) definition = {
        category: 'reports', description: '运维工单、RFC 任务与日报历史兼容报表。',
        descriptionEn: 'Legacy RFC task and daily operational compatibility report table.', source: 'backend/models/report-db.js'
    };
    if (!definition) return {
        name, category: 'other', categoryLabel: '扩展与历史表', categoryLabelEn: 'Extensions & Legacy',
        description: '当前代码尚未登记此表的业务用途；请查看字段结构与建表语句。',
        descriptionEn: 'The current code does not document this table yet; inspect its columns and CREATE statement.',
        documented: false, source: null
    };
    const labels = GROUPS[definition.category];
    return { name, ...definition, categoryLabel: labels[0], categoryLabelEn: labels[1], documented: true };
}

module.exports = { describeTable };
