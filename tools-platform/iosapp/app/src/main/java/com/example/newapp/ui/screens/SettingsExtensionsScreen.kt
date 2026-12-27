package com.example.newapp.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.newapp.shared.model.*
import com.example.newapp.state.DragonClawViewModel
import com.example.newapp.ui.components.QuotaTrendSection
import com.example.newapp.ui.components.SettingsAction
import com.example.newapp.ui.theme.LocalDragonClawPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun trExt(lang: String, zh: String, en: String): String = if (lang == "en") en else zh

private fun formatEpochShort(ms: Long?): String {
    if (ms == null || ms <= 0L) return "-"
    return runCatching {
        SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date(ms))
    }.getOrDefault("-")
}

private fun formatIsoTimestampShort(raw: String?): String {
    if (raw.isNullOrBlank()) return ""
    val patterns = listOf(
        "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
        "yyyy-MM-dd HH:mm:ss"
    )
    for (p in patterns) {
        val parsed = runCatching {
            SimpleDateFormat(p, Locale.US).apply {
                timeZone = java.util.TimeZone.getTimeZone("UTC")
            }.parse(raw)
        }.getOrNull()
        if (parsed != null) {
            return SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(parsed)
        }
    }
    return raw
}

// MARK: - 1. Global Approval Inbox Modal Sheet

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ApprovalInboxModalSheet(
    vm: DragonClawViewModel,
    onDismiss: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(Unit) { vm.loadApprovalInbox() }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = palette.elevatedSurface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.86f)
                .navigationBarsPadding()
                .padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = trExt(lang, "待审批收件箱", "Approval Inbox"),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = palette.inkPrimary,
                    modifier = Modifier.weight(1f)
                )
                IconButton(onClick = { vm.loadApprovalInbox() }) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = palette.accentStrong)
                }
                TextButton(onClick = onDismiss) {
                    Text(trExt(lang, "关闭", "Close"), color = palette.accentStrong)
                }
            }

            vm.approvalInboxError?.takeIf { it.isNotBlank() }?.let { err ->
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = palette.danger.copy(alpha = 0.12f),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(err, color = palette.danger, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (vm.isLoadingApprovalInbox && vm.approvalInboxItems.isEmpty()) {
                    Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = palette.accentStrong)
                    }
                } else if (vm.approvalInboxItems.isEmpty()) {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface,
                        border = BorderStroke(0.5.dp, palette.hairLine),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.padding(24.dp)
                        ) {
                            Icon(Icons.Rounded.VerifiedUser, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(34.dp))
                            Text(trExt(lang, "暂无待审批项", "No pending approvals"), fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                            Text(
                                trExt(lang, "当智能体在任意对话请求关键工具或命令权限时，会集中出现在这里。", "Sensitive tool or command requests from any chat will appear here."),
                                fontSize = 12.sp,
                                color = palette.inkMuted
                            )
                        }
                    }
                } else {
                    vm.approvalInboxItems.forEach { item ->
                        val busy = item.id in vm.resolvingInboxApprovalIds
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = palette.cardSurface,
                            border = BorderStroke(0.5.dp, palette.hairLine),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.padding(14.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Rounded.FrontHand, contentDescription = null, tint = Color(0xFFF59E0B), modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        text = item.title.ifBlank { trExt(lang, "工具审批", "Tool Approval") },
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 14.sp,
                                        color = palette.inkPrimary,
                                        modifier = Modifier.weight(1f)
                                    )
                                    if (item.code.isNotBlank()) {
                                        Surface(shape = CircleShape, color = palette.accent.copy(alpha = 0.14f)) {
                                            Text(
                                                text = "#${item.code}",
                                                fontSize = 11.sp,
                                                fontFamily = FontFamily.Monospace,
                                                fontWeight = FontWeight.Bold,
                                                color = palette.accentStrong,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                                            )
                                        }
                                    }
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (item.label.isNotBlank()) {
                                        Surface(shape = CircleShape, color = palette.chipSurface) {
                                            Text(item.label, fontSize = 11.sp, color = palette.inkPrimary, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                                        }
                                    }
                                    if (item.tool.isNotBlank()) {
                                        Text(item.tool, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.inkMuted)
                                    }
                                }
                                if (item.detail.isNotBlank()) {
                                    Surface(
                                        shape = RoundedCornerShape(10.dp),
                                        color = palette.chipSurface,
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Text(
                                            text = item.detail,
                                            fontSize = 11.5.sp,
                                            fontFamily = FontFamily.Monospace,
                                            color = palette.inkSecondary,
                                            modifier = Modifier.padding(10.dp)
                                        )
                                    }
                                }
                                if (vm.approvalInboxCanApprove) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                                        Button(
                                            onClick = { vm.resolveInboxApproval(item, "allow") },
                                            enabled = !busy,
                                            shape = RoundedCornerShape(10.dp),
                                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong),
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            if (busy) {
                                                CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = Color.White)
                                            } else {
                                                Text(trExt(lang, "允许执行", "Allow"), fontSize = 13.sp, color = Color.White)
                                            }
                                        }
                                        OutlinedButton(
                                            onClick = { vm.resolveInboxApproval(item, "deny") },
                                            enabled = !busy,
                                            shape = RoundedCornerShape(10.dp),
                                            colors = ButtonDefaults.outlinedButtonColors(contentColor = palette.danger),
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Text(trExt(lang, "拒绝", "Deny"), fontSize = 13.sp)
                                        }
                                    }
                                } else {
                                    Text(trExt(lang, "当前账号仅可查看此审批请求", "Read-only for current account"), fontSize = 11.sp, color = palette.inkMuted)
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

// MARK: - 3. Desktop Agent Quotas & Settings Modal Sheet (Admin / SuperAdmin)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DesktopQuotaAndSettingsModalSheet(
    vm: DragonClawViewModel,
    onDismiss: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var quotaResponse by remember { mutableStateOf<DesktopAgentsQuotaResponse?>(null) }
    var loadingQuotas by remember { mutableStateOf(false) }
    var quotaError by remember { mutableStateOf<String?>(null) }

    var owned by remember { mutableStateOf(false) }
    var notOwnedReason by remember { mutableStateOf("") }
    var loadingSettings by remember { mutableStateOf(false) }
    var savingSettings by remember { mutableStateOf(false) }
    var settingsError by remember { mutableStateOf<String?>(null) }
    var settingsSavedMsg by remember { mutableStateOf<String?>(null) }

    var enabled by remember { mutableStateOf(false) }
    var allowSend by remember { mutableStateOf(true) }
    var autoSync by remember { mutableStateOf(true) }
    var claudeAutomation by remember { mutableStateOf(false) }
    var pCodex by remember { mutableStateOf(true) }
    var pClaude by remember { mutableStateOf(true) }
    var pAntigravity by remember { mutableStateOf(true) }
    var pWorkbuddy by remember { mutableStateOf(true) }
    var trendOf by remember { mutableStateOf("") }

    fun loadQuotas(refresh: Boolean) {
        if (vm.token.isBlank()) return
        loadingQuotas = true
        quotaError = null
        vm.sdk.fetchDesktopAgentQuotas(
            token = vm.token,
            refresh = refresh,
            onSuccess = { quotaResponse = it; loadingQuotas = false },
            onError = { quotaError = it; loadingQuotas = false }
        )
    }

    fun loadSettings() {
        if (vm.token.isBlank()) return
        loadingSettings = true
        settingsError = null
        vm.sdk.fetchDesktopAgentSettings(
            token = vm.token,
            onSuccess = { res ->
                loadingSettings = false
                owned = res.owned
                notOwnedReason = res.reason
                res.settings?.let { cfg ->
                    enabled = cfg.enabled
                    allowSend = cfg.allowSend
                    autoSync = cfg.autoSync
                    claudeAutomation = cfg.claudeAutomation
                    pCodex = cfg.providers.codex
                    pClaude = cfg.providers.claudecode
                    pAntigravity = cfg.providers.antigravity
                    pWorkbuddy = cfg.providers.workbuddy
                }
            },
            onError = { loadingSettings = false; settingsError = it }
        )
    }

    LaunchedEffect(Unit) {
        loadSettings()
        loadQuotas(false)
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = palette.elevatedSurface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.9f)
                .navigationBarsPadding()
                .padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = trExt(lang, "桌面 Agent 额度与开关", "Desktop Agents & Quotas"),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = palette.inkPrimary,
                    modifier = Modifier.weight(1f)
                )
                IconButton(onClick = { loadQuotas(true); loadSettings() }) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = palette.accentStrong)
                }
                TextButton(onClick = onDismiss) {
                    Text(trExt(lang, "完成", "Done"), color = palette.accentStrong)
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(trExt(lang, "账户额度看板", "Account Quotas"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.inkMuted)

                quotaError?.takeIf { it.isNotBlank() }?.let { err ->
                    Surface(shape = RoundedCornerShape(12.dp), color = palette.danger.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth()) {
                        Text(err, color = palette.danger, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
                    }
                }

                if (loadingQuotas && quotaResponse == null) {
                    Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = palette.accentStrong)
                    }
                } else if (quotaResponse != null && quotaResponse!!.providers.isNotEmpty()) {
                    quotaResponse!!.providers.forEach { provider ->
                        val q = quotaResponse!!.quotas[provider]
                        val title = when (provider) {
                            "codex" -> "Codex"
                            "claudecode" -> "Claude Code"
                            "antigravity" -> trExt(lang, "Antigravity (反重力)", "Antigravity")
                            else -> provider
                        }
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = palette.cardSurface,
                            border = BorderStroke(0.5.dp, palette.hairLine),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(14.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(title, fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = palette.inkPrimary)
                                    q?.membership?.takeIf { it.isNotBlank() }?.let { mem ->
                                        Spacer(Modifier.width(6.dp))
                                        Surface(shape = CircleShape, color = palette.accent.copy(alpha = 0.14f)) {
                                            Text(mem, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = palette.accentStrong, modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp))
                                        }
                                    }
                                    Spacer(Modifier.weight(1f))
                                    val statusLabel = when {
                                        q == null -> trExt(lang, "读取失败", "Unavailable")
                                        q.status == "cached" && q.cacheReason == "rate_limited" -> trExt(lang, "缓存 · 限流", "Cached · Rate limited")
                                        q.status == "live" -> trExt(lang, "实时", "Live")
                                        q.status == "cached" -> trExt(lang, "缓存", "Cached")
                                        q.status == "signed_out" -> trExt(lang, "未登录", "Signed out")
                                        q.status == "not_installed" -> trExt(lang, "未安装", "Not installed")
                                        q.status == "offline" -> trExt(lang, "未运行", "Offline")
                                        else -> q.status
                                    }
                                    Text(statusLabel, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = if (q?.isUsable == true) palette.accentStrong else palette.inkMuted)
                                }

                                if (q != null && q.isUsable) {
                                    q.groups.forEach { group ->
                                        if (q.groups.size > 1 && group.label.isNotBlank()) {
                                            Text(group.label, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = palette.inkSecondary)
                                        }
                                        group.windows.forEach { win ->
                                            val pct = win.remainingPercent ?: return@forEach
                                            val clamped = pct.coerceIn(0.0, 100.0)
                                            val barColor = when {
                                                clamped > 50.0 -> palette.accentStrong
                                                clamped > 20.0 -> Color(0xFFF59E0B)
                                                else -> palette.danger
                                            }
                                            val winLabel = win.title(lang)
                                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Text(winLabel, fontSize = 11.5.sp, color = palette.inkSecondary, modifier = Modifier.weight(1f))
                                                    Text("${clamped.toInt()}%", fontSize = 12.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, color = barColor)
                                                }
                                                LinearProgressIndicator(
                                                    progress = { (clamped / 100.0).toFloat() },
                                                    color = barColor,
                                                    trackColor = palette.chipSurface,
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .height(6.dp)
                                                        .clip(CircleShape)
                                                )
                                                win.resetsAt?.takeIf { it.isNotBlank() }?.let { reset ->
                                                    Text(
                                                        text = trExt(lang, "重置：${formatIsoTimestampShort(reset)}", "Resets: ${formatIsoTimestampShort(reset)}"),
                                                        fontSize = 10.5.sp,
                                                        color = palette.inkMuted
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    val credits = q.creditsBalance
                                    if (credits != null && credits > 0.0) {
                                        Row {
                                            Text(
                                                if (provider == "antigravity") trExt(lang, "剩余 AI 点数", "Available AI Credits") else trExt(lang, "剩余充值额度", "Remaining Credits"),
                                                fontSize = 11.5.sp,
                                                color = palette.inkSecondary,
                                                modifier = Modifier.weight(1f)
                                            )
                                            Text(
                                                if (credits >= 1.0) "${credits.toInt()} credits" else String.format(Locale.US, "%.2f credits", credits),
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                fontFamily = FontFamily.Monospace,
                                                color = palette.inkPrimary
                                            )
                                        }
                                    } else {
                                        val extra = q.extraUsage
                                        val extraUsed = extra?.used
                                        if (extra?.enabled == true && extraUsed != null) {
                                            Row {
                                                Text(trExt(lang, "用量额度", "Spend Limit"), fontSize = 11.5.sp, color = palette.inkSecondary, modifier = Modifier.weight(1f))
                                                val limitText = extra.limit?.let { String.format(Locale.US, " / %.2f", it) } ?: ""
                                                Text(
                                                    "${extra.currency} ${String.format(Locale.US, "%.2f", extraUsed)}$limitText",
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.SemiBold,
                                                    fontFamily = FontFamily.Monospace,
                                                    color = palette.inkPrimary
                                                )
                                            }
                                        }
                                    }
                                }
                                SettingsAction(
                                    if (trendOf == provider) trExt(lang, "收起趋势", "Hide trend") else trExt(lang, "看趋势", "Show trend"),
                                    { trendOf = if (trendOf == provider) "" else provider },
                                    icon = Icons.Rounded.ShowChart
                                )
                                if (trendOf == provider) QuotaTrendSection(vm, provider)
                            }
                        }
                    }
                } else {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface,
                        border = BorderStroke(0.5.dp, palette.hairLine),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            trExt(lang, "未检测到已启用的桌面 Agent 额度。请先在下方开启连接。", "No active desktop agent quotas. Enable below first."),
                            fontSize = 12.5.sp,
                            color = palette.inkMuted,
                            modifier = Modifier.padding(14.dp)
                        )
                    }
                }

                // Desktop Agent Connector Settings
                Text(trExt(lang, "桌面 Agent 连接开关", "Desktop Agent Connector"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.inkMuted)

                settingsError?.takeIf { it.isNotBlank() }?.let { err ->
                    Surface(shape = RoundedCornerShape(12.dp), color = palette.danger.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth()) {
                        Text(err, color = palette.danger, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
                    }
                }
                settingsSavedMsg?.takeIf { it.isNotBlank() }?.let { msg ->
                    Surface(shape = RoundedCornerShape(12.dp), color = palette.accent.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth()) {
                        Text(msg, color = palette.accentStrong, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
                    }
                }

                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = palette.cardSurface,
                    border = BorderStroke(0.5.dp, palette.hairLine),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(14.dp)) {
                        if (loadingSettings && !owned && notOwnedReason.isBlank()) {
                            Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(color = palette.accentStrong)
                            }
                        } else if (!owned && notOwnedReason.isNotBlank()) {
                            Text(notOwnedReason, fontSize = 12.5.sp, color = palette.inkMuted)
                        } else {
                            ToggleSettingRow(trExt(lang, "启用本机桌面 Agent 连接", "Enable Desktop Agent"), enabled) { enabled = it }
                            ToggleSettingRow(trExt(lang, "允许手机/网页端发送消息", "Allow Sending Messages"), allowSend) { allowSend = it }
                            ToggleSettingRow(trExt(lang, "后台自动同步会话", "Auto Background Sync"), autoSync) { autoSync = it }
                            ToggleSettingRow(trExt(lang, "Claude 桌面自动化", "Claude Automation"), claudeAutomation) { claudeAutomation = it }
                            HorizontalDivider(color = palette.hairLine, modifier = Modifier.padding(vertical = 6.dp))
                            Text(trExt(lang, "启用的客户端", "Enabled Providers"), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = palette.inkMuted)
                            ToggleSettingRow("Codex", pCodex) { pCodex = it }
                            ToggleSettingRow("Claude Code", pClaude) { pClaude = it }
                            ToggleSettingRow(trExt(lang, "Antigravity（反重力）", "Antigravity"), pAntigravity) { pAntigravity = it }
                            ToggleSettingRow("WorkBuddy", pWorkbuddy) { pWorkbuddy = it }
                            Spacer(Modifier.height(6.dp))
                            Button(
                                onClick = {
                                    savingSettings = true
                                    settingsError = null
                                    settingsSavedMsg = null
                                    vm.sdk.saveDesktopAgentSettings(
                                        token = vm.token,
                                        request = DesktopAgentSettingsUpdateRequest(
                                            enabled = enabled,
                                            autoSync = autoSync,
                                            allowSend = allowSend,
                                            claudeAutomation = claudeAutomation,
                                            providers = DesktopAgentProvidersConfig(
                                                codex = pCodex,
                                                claudecode = pClaude,
                                                antigravity = pAntigravity,
                                                workbuddy = pWorkbuddy
                                            )
                                        ),
                                        onSuccess = {
                                            savingSettings = false
                                            settingsSavedMsg = trExt(lang, "桌面 Agent 设置已保存", "Desktop agent settings saved")
                                            loadQuotas(false)
                                            vm.loadSessions()
                                        },
                                        onError = { savingSettings = false; settingsError = it }
                                    )
                                },
                                enabled = !savingSettings,
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                if (savingSettings) {
                                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                                } else {
                                    Text(trExt(lang, "保存桌面 Agent 设置", "Save Settings"), color = Color.White, fontSize = 13.5.sp)
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun ToggleSettingRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val palette = LocalDragonClawPalette.current
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Text(label, fontSize = 13.5.sp, color = palette.inkPrimary, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

// MARK: - 4. Account & Login Security Modal Sheet

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountAndSecurityModalSheet(
    vm: DragonClawViewModel,
    onDismiss: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var currentPwd by remember { mutableStateOf("") }
    var newPwd by remember { mutableStateOf("") }
    var confirmPwd by remember { mutableStateOf("") }
    var changingPwd by remember { mutableStateOf(false) }

    var securityEnabled by remember { mutableStateOf(true) }
    var alertOnLock by remember { mutableStateOf(true) }
    var sessionMaxAgeHours by remember { mutableIntStateOf(168) }
    var savingSecurity by remember { mutableStateOf(false) }
    var locks by remember { mutableStateOf<List<AuthSecurityLockItem>>(emptyList()) }

    var users by remember { mutableStateOf<List<AuthUserSummary>>(emptyList()) }
    var showCreateUserDialog by remember { mutableStateOf(false) }
    var newUsername by remember { mutableStateOf("") }
    var newDisplayName by remember { mutableStateOf("") }
    var newUserPassword by remember { mutableStateOf("") }
    var creatingUser by remember { mutableStateOf(false) }

    var resetPwdUser by remember { mutableStateOf<AuthUserSummary?>(null) }
    var resetPwdDraft by remember { mutableStateOf("") }
    var deleteUserTarget by remember { mutableStateOf<AuthUserSummary?>(null) }

    var statusBanner by remember { mutableStateOf<String?>(null) }
    var errorBanner by remember { mutableStateOf<String?>(null) }

    fun loadSuperData() {
        if (!vm.isSuper || vm.token.isBlank()) return
        vm.sdk.fetchAuthSecuritySettings(vm.token, onSuccess = { cfg ->
            securityEnabled = cfg.enabled
            alertOnLock = cfg.alertOnLock
            sessionMaxAgeHours = cfg.sessionMaxAgeHours
        }, onError = { errorBanner = it })
        vm.sdk.fetchAuthSecurityLocks(vm.token, onSuccess = { locks = it }, onError = {})
        vm.sdk.fetchAuthUsers(vm.token, onSuccess = { users = it }, onError = { errorBanner = it })
    }

    LaunchedEffect(Unit) { loadSuperData() }

    val sessionOptions = listOf(
        24 to trExt(lang, "1 天", "1d"),
        72 to trExt(lang, "3 天", "3d"),
        168 to trExt(lang, "7 天", "7d"),
        336 to trExt(lang, "14 天", "14d"),
        720 to trExt(lang, "30 天", "30d"),
        2160 to trExt(lang, "90 天", "90d")
    )

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = palette.elevatedSurface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.9f)
                .navigationBarsPadding()
                .padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = trExt(lang, "账号与登录安全", "Account & Security"),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = palette.inkPrimary,
                    modifier = Modifier.weight(1f)
                )
                if (vm.isSuper) {
                    IconButton(onClick = { loadSuperData() }) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = palette.accentStrong)
                    }
                }
                TextButton(onClick = onDismiss) {
                    Text(trExt(lang, "完成", "Done"), color = palette.accentStrong)
                }
            }

            errorBanner?.takeIf { it.isNotBlank() }?.let { err ->
                Surface(shape = RoundedCornerShape(12.dp), color = palette.danger.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth()) {
                    Text(err, color = palette.danger, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
                }
            }
            statusBanner?.takeIf { it.isNotBlank() }?.let { msg ->
                Surface(shape = RoundedCornerShape(12.dp), color = palette.accent.copy(alpha = 0.12f), modifier = Modifier.fillMaxWidth()) {
                    Text(msg, color = palette.accentStrong, fontSize = 12.sp, modifier = Modifier.padding(10.dp))
                }
            }

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                // Change Own Password
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = palette.cardSurface,
                    border = BorderStroke(0.5.dp, palette.hairLine),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(14.dp)) {
                        Text(trExt(lang, "修改我的密码", "Change My Password"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                        OutlinedTextField(
                            value = currentPwd,
                            onValueChange = { currentPwd = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            placeholder = { Text(trExt(lang, "当前密码", "Current password")) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = newPwd,
                            onValueChange = { newPwd = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            placeholder = { Text(trExt(lang, "新密码（至少 8 位）", "New password (min 8 chars)")) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = confirmPwd,
                            onValueChange = { confirmPwd = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            placeholder = { Text(trExt(lang, "确认新密码", "Confirm new password")) },
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = {
                                changingPwd = true
                                errorBanner = null
                                statusBanner = null
                                vm.sdk.changeOwnPassword(
                                    token = vm.token,
                                    currentPassword = currentPwd,
                                    newPassword = newPwd,
                                    onSuccess = {
                                        changingPwd = false
                                        currentPwd = ""
                                        newPwd = ""
                                        confirmPwd = ""
                                        statusBanner = trExt(lang, "密码修改成功（已同步更新本机记住的密码）", "Password updated successfully")
                                    },
                                    onError = { changingPwd = false; errorBanner = it }
                                )
                            },
                            enabled = !changingPwd && currentPwd.isNotEmpty() && newPwd.length >= 8 && newPwd == confirmPwd,
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            if (changingPwd) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                            } else {
                                Text(trExt(lang, "更新密码", "Update Password"), color = Color.White, fontSize = 13.5.sp)
                            }
                        }
                    }
                }

                if (vm.isSuper) {
                    // Login Security Policy
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface,
                        border = BorderStroke(0.5.dp, palette.hairLine),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(14.dp)) {
                            Text(trExt(lang, "登录安全策略（超级管理员）", "Login Security Policy"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                            ToggleSettingRow(trExt(lang, "启用防暴力破解锁定", "Brute-force Protection"), securityEnabled) { securityEnabled = it }
                            ToggleSettingRow(trExt(lang, "触发锁定时推送告警", "Alert on Lockout"), alertOnLock) { alertOnLock = it }
                            Text(trExt(lang, "登录会话有效期（${sessionMaxAgeHours}h）", "Session Lifetime (${sessionMaxAgeHours}h)"), fontSize = 12.5.sp, color = palette.inkSecondary)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                sessionOptions.forEach { (hrs, label) ->
                                    FilterChip(
                                        selected = sessionMaxAgeHours == hrs,
                                        onClick = { sessionMaxAgeHours = hrs },
                                        label = { Text(label, fontSize = 11.5.sp) }
                                    )
                                }
                            }
                            Button(
                                onClick = {
                                    savingSecurity = true
                                    errorBanner = null
                                    statusBanner = null
                                    vm.sdk.saveAuthSecuritySettings(
                                        token = vm.token,
                                        request = AuthSecuritySettingsUpdateRequest(
                                            enabled = securityEnabled,
                                            sessionMaxAgeHours = sessionMaxAgeHours,
                                            alertOnLock = alertOnLock
                                        ),
                                        onSuccess = { cfg ->
                                            savingSecurity = false
                                            securityEnabled = cfg.enabled
                                            alertOnLock = cfg.alertOnLock
                                            sessionMaxAgeHours = cfg.sessionMaxAgeHours
                                            statusBanner = trExt(lang, "登录安全策略已保存", "Security policy saved")
                                        },
                                        onError = { savingSecurity = false; errorBanner = it }
                                    )
                                },
                                enabled = !savingSecurity,
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(trExt(lang, "保存安全策略", "Save Security Policy"), color = Color.White, fontSize = 13.5.sp)
                            }
                        }
                    }

                    // Active Locks
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface,
                        border = BorderStroke(0.5.dp, palette.hairLine),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(14.dp)) {
                            Text(trExt(lang, "当前登录锁定 (${locks.size})", "Active Lockouts (${locks.size})"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                            if (locks.isEmpty()) {
                                Text(trExt(lang, "当前没有被锁定的账号或 IP", "No active account or IP lockouts"), fontSize = 12.sp, color = palette.inkMuted)
                            } else {
                                locks.forEach { lock ->
                                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(lock.username ?: lock.ip ?: lock.lock_key, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                                            Text(
                                                "${lock.lock_type} · ${trExt(lang, "失败 ${lock.fail_count} 次 · 剩余 ${lock.retry_after_seconds}s", "${lock.fail_count} fails · ${lock.retry_after_seconds}s left")}",
                                                fontSize = 11.sp,
                                                color = palette.inkMuted
                                            )
                                        }
                                        TextButton(onClick = {
                                            vm.sdk.unlockAuthSecurityLock(vm.token, lock.lock_key, onSuccess = {
                                                locks = locks.filterNot { it.lock_key == lock.lock_key }
                                                statusBanner = trExt(lang, "已解除锁定", "Lockout removed")
                                            }, onError = { errorBanner = it })
                                        }) {
                                            Text(trExt(lang, "解锁", "Unlock"), color = palette.accentStrong, fontSize = 12.5.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Platform Accounts
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = palette.cardSurface,
                        border = BorderStroke(0.5.dp, palette.hairLine),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(14.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                Text(trExt(lang, "平台账号管理 (${users.size})", "Platform Users (${users.size})"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary, modifier = Modifier.weight(1f))
                                TextButton(onClick = {
                                    newUsername = ""
                                    newDisplayName = ""
                                    newUserPassword = ""
                                    showCreateUserDialog = true
                                }) {
                                    Icon(Icons.Rounded.PersonAdd, contentDescription = null, modifier = Modifier.size(16.dp), tint = palette.accentStrong)
                                    Spacer(Modifier.width(4.dp))
                                    Text(trExt(lang, "新增", "Add"), color = palette.accentStrong, fontSize = 12.5.sp)
                                }
                            }
                            users.forEach { user ->
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text(user.username, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                                            Surface(
                                                shape = CircleShape,
                                                color = if (user.isSuper) palette.accent.copy(alpha = 0.14f) else palette.chipSurface
                                            ) {
                                                Text(
                                                    text = if (user.isSuper) trExt(lang, "超管", "Super") else user.role,
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = if (user.isSuper) palette.accentStrong else palette.inkMuted,
                                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp)
                                                )
                                            }
                                        }
                                        val sub = listOf(user.displayName, user.teamName).filter { it.isNotBlank() }.joinToString(" · ")
                                        if (sub.isNotBlank()) {
                                            Text(sub, fontSize = 11.sp, color = palette.inkMuted)
                                        }
                                    }
                                    if (!user.isSuper) {
                                        IconButton(onClick = { resetPwdUser = user; resetPwdDraft = "" }, modifier = Modifier.size(32.dp)) {
                                            Icon(Icons.Rounded.Key, contentDescription = "Reset", tint = palette.accentStrong, modifier = Modifier.size(17.dp))
                                        }
                                        IconButton(onClick = { deleteUserTarget = user }, modifier = Modifier.size(32.dp)) {
                                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "Delete", tint = palette.danger, modifier = Modifier.size(17.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(Modifier.height(16.dp))
            }
        }
    }

    if (showCreateUserDialog) {
        AlertDialog(
            onDismissRequest = { showCreateUserDialog = false },
            containerColor = palette.cardSurface,
            title = { Text(trExt(lang, "新增平台账号", "Create User"), color = palette.inkPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = newUsername, onValueChange = { newUsername = it }, singleLine = true, placeholder = { Text(trExt(lang, "用户名", "Username")) }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = newDisplayName, onValueChange = { newDisplayName = it }, singleLine = true, placeholder = { Text(trExt(lang, "显示名称（可选）", "Display name")) }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = newUserPassword, onValueChange = { newUserPassword = it }, singleLine = true, visualTransformation = PasswordVisualTransformation(), placeholder = { Text(trExt(lang, "初始密码（至少 8 位）", "Password (min 8)")) }, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !creatingUser && newUsername.isNotBlank() && newUserPassword.length >= 8,
                    onClick = {
                        creatingUser = true
                        val u = newUsername.trim()
                        vm.sdk.createAuthUser(vm.token, u, newUserPassword, newDisplayName.trim().ifBlank { null }, onSuccess = {
                            creatingUser = false
                            showCreateUserDialog = false
                            statusBanner = trExt(lang, "账号 $u 创建成功", "Created user $u")
                            loadSuperData()
                        }, onError = { creatingUser = false; errorBanner = it })
                    }
                ) { Text(trExt(lang, "创建", "Create"), color = palette.accentStrong) }
            },
            dismissButton = {
                TextButton(onClick = { showCreateUserDialog = false }) { Text(trExt(lang, "取消", "Cancel"), color = palette.inkMuted) }
            }
        )
    }

    resetPwdUser?.let { target ->
        AlertDialog(
            onDismissRequest = { resetPwdUser = null },
            containerColor = palette.cardSurface,
            title = { Text(trExt(lang, "重置 ${target.username} 的密码", "Reset ${target.username}'s password"), color = palette.inkPrimary) },
            text = {
                OutlinedTextField(
                    value = resetPwdDraft,
                    onValueChange = { resetPwdDraft = it },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    placeholder = { Text(trExt(lang, "新密码（至少 8 位）", "New password (min 8)")) },
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    enabled = resetPwdDraft.length >= 8,
                    onClick = {
                        vm.sdk.resetAuthUserPassword(vm.token, target.username, resetPwdDraft, onSuccess = {
                            statusBanner = trExt(lang, "已重置 ${target.username} 的密码", "Password reset for ${target.username}")
                        }, onError = { errorBanner = it })
                        resetPwdUser = null
                    }
                ) { Text(trExt(lang, "确认重置", "Reset"), color = palette.accentStrong) }
            },
            dismissButton = {
                TextButton(onClick = { resetPwdUser = null }) { Text(trExt(lang, "取消", "Cancel"), color = palette.inkMuted) }
            }
        )
    }

    deleteUserTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteUserTarget = null },
            containerColor = palette.cardSurface,
            title = { Text(trExt(lang, "删除账号", "Delete User"), color = palette.inkPrimary) },
            text = { Text(trExt(lang, "确定要删除账号 ${target.username} 吗？", "Delete user ${target.username}?"), color = palette.inkSecondary) },
            confirmButton = {
                TextButton(onClick = {
                    vm.sdk.deleteAuthUser(vm.token, target.username, purge = false, onSuccess = {
                        users = users.filterNot { it.username == target.username }
                        statusBanner = trExt(lang, "已删除账号 ${target.username}", "Deleted user ${target.username}")
                    }, onError = { errorBanner = it })
                    deleteUserTarget = null
                }) { Text(trExt(lang, "删除", "Delete"), color = palette.danger) }
            },
            dismissButton = {
                TextButton(onClick = { deleteUserTarget = null }) { Text(trExt(lang, "取消", "Cancel"), color = palette.inkMuted) }
            }
        )
    }
}
