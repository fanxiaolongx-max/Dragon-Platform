package com.example.newapp.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.newapp.shared.model.*
import com.example.newapp.shared.util.QuotaTrend
import com.example.newapp.state.DragonClawViewModel
import com.example.newapp.ui.components.*
import com.example.newapp.ui.theme.LocalDragonClawPalette
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** The settings pages that open as a sheet of their own, in menu order. */
enum class PlatformSheet(val titleZh: String, val titleEn: String, val icon: ImageVector) {
    AI_MODELS("AI 模型", "AI Models", Icons.Rounded.Psychology),
    AGENT_TOOLS("智能体工具", "Agent Tools", Icons.Rounded.Extension),
    CHANNELS("微信与 WeLink", "WeChat & WeLink", Icons.Rounded.Forum),
    VAULT("保险箱", "Vault", Icons.Rounded.Lock);

    /** The same roles as on the web: members keep their own vault, admins manage models, the owner manages channels. */
    fun visibleTo(vm: DragonClawViewModel): Boolean = when (this) {
        AI_MODELS -> vm.role == "admin" || vm.isSuper
        CHANNELS -> vm.isSuper
        AGENT_TOOLS, VAULT -> true
    }
}

private fun shortTime(ms: Long?): String =
    if (ms == null || ms <= 0L) "" else SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date(ms))

/** Everything that is rarely used stays on the web; this opens the right page there, already signed in. */
@Composable
private fun FullWebLink(text: String, onClick: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 10.dp)
    ) {
        Text(text, fontSize = 12.5.sp, color = palette.accentStrong, modifier = Modifier.weight(1f))
        Icon(Icons.AutoMirrored.Rounded.OpenInNew, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(15.dp))
    }
}

// MARK: - AI models & providers (admin)

@Composable
fun AiModelsModalSheet(vm: DragonClawViewModel, onDismiss: () -> Unit) {
    val lang = vm.language
    var settings by remember { mutableStateOf<AiSettingsOverview?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf("") }
    var openRow by remember { mutableStateOf("") }
    val tests = remember { mutableStateMapOf<String, AiConnectionTestResult>() }
    var keyTarget by remember { mutableStateOf<AiProfileItem?>(null) }

    fun load() {
        vm.sdk.fetchAiSettings(vm.token, onSuccess = { settings = it; error = null }, onError = { error = it })
    }
    fun change(key: String, call: (onSuccess: (AiSettingsOverview) -> Unit, onError: (String) -> Unit) -> Unit) {
        busy = key
        error = null
        call({ settings = it; busy = ""; vm.loadModels() }, { error = it; busy = "" })
    }
    LaunchedEffect(Unit) { load() }

    SettingsSheet(settingsText(lang, "AI 模型", "AI Models"), lang, onDismiss, onRefresh = ::load, header = { SettingsNotice(error, isError = true) }) {
        val data = settings
        if (data == null) {
            if (error == null) SettingsLoading()
        } else {
            SettingsCard {
                SettingsToggle(
                    title = settingsText(lang, "主模型出错时自动换一个", "Switch automatically when the main model fails"),
                    hint = settingsText(lang, "只换到已填好密钥的其他对话模型", "Only to other chat models whose key is set"),
                    checked = data.autoSwitchEnabled,
                    enabled = busy.isEmpty(),
                    onChange = { next -> change("auto") { ok, fail -> vm.sdk.setAiAutoSwitch(vm.token, next, ok, fail) } }
                )
            }
            listOf(
                "chat" to settingsText(lang, "对话模型", "Chat"),
                "image" to settingsText(lang, "绘图模型", "Images"),
                "video" to settingsText(lang, "视频模型", "Video")
            ).forEach { (category, title) ->
                val profiles = data.profiles.filter { if (category == "chat") it.isChat else it.category == category }.sortedByDescending { it.isActive }
                if (profiles.isEmpty()) return@forEach
                SettingsHeading(title)
                if (category == "chat") SettingsHint(settingsText(lang, "点模型名可以设为默认或测试连接；关掉开关，它就不再出现在对话的模型列表里。", "Tap a model to make it the default or test it. Turn it off to remove it from the model list in chats."))
                profiles.forEach { profile ->
                    AiProfileCard(
                        profile = profile,
                        lang = lang,
                        busy = busy,
                        openRow = openRow,
                        tests = tests,
                        onOpenRow = { openRow = if (openRow == it) "" else it },
                        onDefault = { model -> change("default:${profile.id}:$model") { ok, fail -> vm.sdk.setDefaultAiModel(vm.token, profile, model, ok, fail) } },
                        onEnabled = { model, next -> change("enable:${profile.id}:$model") { ok, fail -> vm.sdk.setAiModelEnabled(vm.token, profile, model, next, ok, fail) } },
                        onTest = { model ->
                            val key = "${profile.id}:$model"
                            busy = "test:$key"
                            tests.remove(key)
                            vm.sdk.testAiModel(vm.token, profile, model, onSuccess = { tests[key] = it; busy = "" }, onError = { tests[key] = AiConnectionTestResult(error = it); busy = "" })
                        },
                        onKey = { keyTarget = profile }
                    )
                }
            }
            FullWebLink(settingsText(lang, "新增供应商、改地址和参数（网页完整版）", "Add providers, change addresses and parameters (web)")) { onDismiss(); vm.openWebSettings("ai") }
        }
    }

    keyTarget?.let { profile ->
        AiKeyDialog(
            profile = profile,
            lang = lang,
            onDismiss = { keyTarget = null },
            onSave = { key, done, fail ->
                vm.sdk.updateAiApiKey(vm.token, profile.id, key, onSuccess = {
                    settings = it
                    tests.keys.filter { name -> name.startsWith("${profile.id}:") }.forEach(tests::remove)
                    vm.loadModels()
                    done()
                }, onError = fail)
            }
        )
    }
}

@Composable
private fun AiProfileCard(
    profile: AiProfileItem,
    lang: String,
    busy: String,
    openRow: String,
    tests: Map<String, AiConnectionTestResult>,
    onOpenRow: (String) -> Unit,
    onDefault: (String) -> Unit,
    onEnabled: (String, Boolean) -> Unit,
    onTest: (String) -> Unit,
    onKey: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    var all by remember(profile.id) { mutableStateOf(false) }
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(profile.name, fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = palette.inkPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    if (profile.isActive) SettingsPill(settingsText(lang, "正在使用", "In use"), palette.accentStrong)
                    if (profile.locked) SettingsPill(settingsText(lang, "平台公共", "Shared"), palette.info)
                }
                val key = when {
                    !profile.needsKey -> settingsText(lang, "不需要密钥", "No key needed")
                    !profile.hasApiKey -> settingsText(lang, "还没填密钥", "Key not set")
                    !profile.keyLooksValid -> settingsText(lang, "密钥格式不对", "Key looks wrong")
                    profile.maskedApiKey.isNotBlank() -> settingsText(lang, "密钥 ${profile.maskedApiKey}", "Key ${profile.maskedApiKey}")
                    else -> settingsText(lang, "密钥已设置", "Key set")
                }
                Text(
                    listOf(profile.host, key).filter { it.isNotBlank() }.joinToString(" · "),
                    fontSize = 11.5.sp,
                    color = if (profile.keyReady || profile.locked) palette.inkMuted else palette.danger
                )
            }
            if (!profile.locked && profile.needsKey) {
                SettingsAction(if (profile.hasApiKey) settingsText(lang, "换密钥", "Change key") else settingsText(lang, "填密钥", "Set key"), onKey, icon = Icons.Rounded.Key)
            }
        }
        val shown = if (all || profile.models.size <= 6) profile.models else profile.models.take(5)
        shown.forEach { model ->
            val key = "${profile.id}:$model"
            val isDefault = profile.isDefault(model)
            val enabled = profile.isEnabled(model)
            HorizontalDivider(color = palette.hairLine)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { onOpenRow(key) }
                    .heightIn(min = 44.dp)
            ) {
                Text(
                    model,
                    fontSize = 13.sp,
                    fontWeight = if (isDefault) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (enabled) palette.inkPrimary else palette.inkMuted,
                    modifier = Modifier.weight(1f).padding(end = 10.dp)
                )
                when {
                    isDefault -> SettingsPill(settingsText(lang, "默认", "Default"), palette.accentStrong)
                    busy == "enable:$key" || busy == "default:$key" -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = palette.accentStrong)
                    profile.isChat && !profile.locked -> SettingsSwitch(model, enabled, busy.isEmpty()) { onEnabled(model, it) }
                    else -> Icon(Icons.Rounded.MoreHoriz, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(18.dp))
                }
            }
            if (openRow == key) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    // A shared profile is read only: a team can use its main model as the default, not another one.
                    if (!isDefault && (!profile.locked || model == profile.model)) {
                        SettingsAction(settingsText(lang, "设为默认", "Make default"), { onDefault(model) }, enabled = busy.isEmpty() && profile.keyReady, busy = busy == "default:$key")
                    }
                    SettingsAction(settingsText(lang, "测试连接", "Test"), { onTest(model) }, enabled = busy.isEmpty(), busy = busy == "test:$key")
                }
                if (!profile.isChat) SettingsHint(settingsText(lang, "测试会真的生成一次，可能产生费用。", "Testing generates something for real and may cost money."))
            }
            tests[key]?.let { result ->
                if (result.success) {
                    val seconds = "%.1f".format(Locale.US, (result.durationMs / 1000.0).coerceAtLeast(0.1))
                    SettingsNotice(settingsText(lang, "可以用，$seconds 秒回复", "Works, replied in $seconds s"))
                } else {
                    // What to do first; the provider's own words after it, for whoever has to look it up.
                    SettingsNotice(result.hint.ifBlank { result.error }, isError = true)
                    if (result.hint.isNotBlank() && result.error.isNotBlank()) SettingsHint(result.error.take(300))
                }
            }
        }
        if (shown.size < profile.models.size) {
            TextButton(onClick = { all = true }) { Text(settingsText(lang, "显示全部 ${profile.models.size} 个", "Show all ${profile.models.size}"), fontSize = 12.5.sp, color = palette.accentStrong) }
        }
    }
}

@Composable
private fun AiKeyDialog(
    profile: AiProfileItem,
    lang: String,
    onDismiss: () -> Unit,
    onSave: (String, () -> Unit, (String) -> Unit) -> Unit
) {
    val palette = LocalDragonClawPalette.current
    var draft by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!saving) onDismiss() },
        containerColor = palette.cardSurface,
        title = { Text(profile.name, color = palette.inkPrimary, fontSize = 17.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SettingsField(settingsText(lang, "新的 API 密钥", "New API key"), draft, { draft = it }, secret = true)
                SettingsHint(settingsText(lang, "保存后马上生效，旧密钥会被换掉。", "Takes effect at once and replaces the old key."))
                SettingsNotice(error, isError = true)
            }
        },
        confirmButton = {
            SettingsDialogButton(settingsText(lang, "保存", "Save"), enabled = draft.isNotBlank() && !saving) {
                saving = true
                onSave(draft, { saving = false; onDismiss() }, { saving = false; error = it })
            }
        },
        dismissButton = {
            SettingsDialogButton(settingsText(lang, "取消", "Cancel"), enabled = !saving, quiet = true, onClick = onDismiss)
        }
    )
}

// MARK: - Vault

private class VaultEdit(val login: VaultLoginItem? = null, val secret: VaultSecretItem? = null, val isLogin: Boolean)
private class VaultAsk(val id: String, val name: String, val isLogin: Boolean)

@Composable
fun VaultModalSheet(vm: DragonClawViewModel, onDismiss: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    val context = LocalContext.current
    var vault by remember { mutableStateOf<VaultOverview?>(null) }
    var tab by remember { mutableIntStateOf(0) }
    var query by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var openId by remember { mutableStateOf("") }
    var edit by remember { mutableStateOf<VaultEdit?>(null) }
    var ask by remember { mutableStateOf<VaultAsk?>(null) }
    var remove by remember { mutableStateOf<VaultAsk?>(null) }
    var shown by remember { mutableStateOf<Pair<String, String>?>(null) } // id to plain text

    fun load() {
        vm.sdk.fetchVault(vm.token, onSuccess = { vault = it; error = null }, onError = { error = it })
    }
    fun done(message: String) { notice = message; error = null; load() }
    LaunchedEffect(Unit) { load() }
    LaunchedEffect(shown) { if (shown != null) { delay(30_000L); shown = null } }

    val logins = vault?.logins.orEmpty().filter { query.isBlank() || "${it.origin} ${it.username} ${it.label}".contains(query.trim(), ignoreCase = true) }
    val secrets = vault?.secrets.orEmpty().filter { query.isBlank() || "${it.name} ${it.label}".contains(query.trim(), ignoreCase = true) }

    SettingsSheet(settingsText(lang, "保险箱", "Vault"), lang, onDismiss, onRefresh = ::load, header = {
        SettingsTabs(
            listOf(
                settingsText(lang, "网站登录 ${vault?.logins?.size ?: ""}", "Logins ${vault?.logins?.size ?: ""}").trim(),
                settingsText(lang, "密钥 ${vault?.secrets?.size ?: ""}", "Secrets ${vault?.secrets?.size ?: ""}").trim()
            ),
            tab
        ) { tab = it; openId = ""; query = "" }
        SettingsNotice(error, isError = true)
        SettingsNotice(notice)
    }) {
        if (vault == null) {
            if (error == null) SettingsLoading()
            return@SettingsSheet
        }
        SettingsHint(
            if (tab == 0) settingsText(lang, "电脑上的 Dragon 浏览器用这些账号自动登录。只有你自己能看到，密码加密保存。", "The Dragon browser on your computer signs in with these. Only you can see them; passwords are stored encrypted.")
            else settingsText(lang, "智能体干活时按名称取用这些密钥，不会把内容写进对话。只有你自己能看到。", "Agents use these secrets by name and never write them into chats. Only you can see them.")
        )
        if ((if (tab == 0) vault!!.logins.size else vault!!.secrets.size) > 5) SettingsSearch(query, { query = it }, settingsText(lang, "搜索", "Search"))
        SettingsAction(
            if (tab == 0) settingsText(lang, "添加网站登录", "Add login") else settingsText(lang, "添加密钥", "Add secret"),
            { edit = VaultEdit(isLogin = tab == 0) },
            icon = Icons.Rounded.Add,
            primary = true
        )
        if (tab == 0) {
            if (logins.isEmpty()) SettingsHint(if (query.isBlank()) settingsText(lang, "还没有保存的登录。", "No saved logins yet.") else settingsText(lang, "没有找到。", "Nothing found."))
            logins.forEach { item ->
                VaultRow(
                    title = item.host,
                    subtitle = listOf(item.username, item.label).filter { it.isNotBlank() }.joinToString(" · "),
                    lastUsedAt = item.lastUsedAt,
                    lang = lang,
                    icon = Icons.Rounded.Language,
                    open = openId == item.id,
                    plainText = shown?.takeIf { it.first == item.id }?.second,
                    revealLabel = settingsText(lang, "看密码", "Show password"),
                    onToggle = { openId = if (openId == item.id) "" else item.id },
                    onReveal = { ask = VaultAsk(item.id, item.host, true) },
                    onHide = { shown = null },
                    onCopy = { copySensitive(context, it); notice = settingsText(lang, "已复制", "Copied") },
                    onEdit = { edit = VaultEdit(login = item, isLogin = true) },
                    onRemove = { remove = VaultAsk(item.id, "${item.host}（${item.username}）", true) }
                ) {
                    fun save(fill: Boolean, submit: Boolean) = vm.sdk.setVaultAutoFill(vm.token, item.id, fill, submit, onSuccess = { error = null; load() }, onError = { error = it })
                    SettingsToggle(settingsText(lang, "打开登录页时自动填写", "Fill in on the sign-in page"), item.autoFill, { save(it, item.autoSubmit) })
                    SettingsToggle(settingsText(lang, "填好后自动点登录", "Then sign in automatically"), item.autoFill && item.autoSubmit, { save(item.autoFill, it) }, enabled = item.autoFill)
                }
            }
            if (query.isBlank() && vault!!.neverSave.isNotEmpty()) {
                SettingsHeading(settingsText(lang, "不再询问保存的网站", "Sites that never ask to save"))
                SettingsCard {
                    vault!!.neverSave.forEach { origin ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(origin.substringAfter("://"), fontSize = 13.sp, color = palette.inkPrimary, modifier = Modifier.weight(1f))
                            SettingsAction(settingsText(lang, "恢复询问", "Ask again"), {
                                vm.sdk.allowVaultSite(vm.token, origin, onSuccess = { load() }, onError = { error = it })
                            })
                        }
                    }
                }
            }
        } else {
            if (secrets.isEmpty()) SettingsHint(if (query.isBlank()) settingsText(lang, "还没有保存的密钥。", "No saved secrets yet.") else settingsText(lang, "没有找到。", "Nothing found."))
            secrets.forEach { item ->
                VaultRow(
                    title = item.name,
                    subtitle = listOf(secretCategoryName(item.category, lang), item.label).filter { it.isNotBlank() }.joinToString(" · "),
                    lastUsedAt = item.lastUsedAt,
                    lang = lang,
                    icon = Icons.Rounded.Key,
                    open = openId == item.id,
                    plainText = shown?.takeIf { it.first == item.id }?.second,
                    revealLabel = settingsText(lang, "看内容", "Show value"),
                    onToggle = { openId = if (openId == item.id) "" else item.id },
                    onReveal = { ask = VaultAsk(item.id, item.name, false) },
                    onHide = { shown = null },
                    onCopy = { copySensitive(context, it); notice = settingsText(lang, "已复制", "Copied") },
                    onEdit = { edit = VaultEdit(secret = item, isLogin = false) },
                    onRemove = { remove = VaultAsk(item.id, item.name, false) }
                )
            }
        }
    }

    edit?.let { target -> VaultEditDialog(vm, target, lang, onDismiss = { edit = null }, onSaved = { edit = null; done(settingsText(lang, "已保存", "Saved")) }) }

    ask?.let { target ->
        VaultPasswordDialog(vm, target, lang, onDismiss = { ask = null }, onShown = { shown = target.id to it; ask = null })
    }

    remove?.let { target ->
        SettingsConfirm(
            title = settingsText(lang, "删除“${target.name}”？", "Delete \"${target.name}\"?"),
            text = settingsText(lang, "删除后不能恢复。用到它的自动登录或智能体任务会失败。", "This cannot be undone. Automatic sign-ins and agent tasks that use it will fail."),
            confirm = settingsText(lang, "删除", "Delete"),
            lang = lang,
            onDismiss = { remove = null },
            onConfirm = {
                val ok = { openId = ""; done(settingsText(lang, "已删除", "Deleted")) }
                val fail = { message: String -> error = message }
                if (target.isLogin) vm.sdk.deleteVaultLogin(vm.token, target.id, ok, fail) else vm.sdk.deleteVaultSecret(vm.token, target.id, ok, fail)
            }
        )
    }
}

private fun secretCategoryName(category: String, lang: String): String = when (category) {
    "api_key" -> settingsText(lang, "API 密钥", "API key")
    "token" -> settingsText(lang, "访问令牌", "Token")
    "cert" -> settingsText(lang, "证书或私钥", "Certificate or key")
    else -> settingsText(lang, "其他", "Other")
}

@Composable
private fun VaultRow(
    title: String,
    subtitle: String,
    lastUsedAt: Long?,
    lang: String,
    icon: ImageVector,
    open: Boolean,
    plainText: String?,
    revealLabel: String,
    onToggle: () -> Unit,
    onReveal: () -> Unit,
    onHide: () -> Unit,
    onCopy: (String) -> Unit,
    onEdit: () -> Unit,
    onRemove: () -> Unit,
    extra: @Composable ColumnScope.() -> Unit = {}
) {
    val palette = LocalDragonClawPalette.current
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(onClick = onToggle)) {
            Icon(icon, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(19.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                if (subtitle.isNotBlank()) Text(subtitle, fontSize = 12.sp, color = palette.inkSecondary)
                Text(
                    if (lastUsedAt == null || lastUsedAt <= 0L) settingsText(lang, "还没用过", "Never used") else settingsText(lang, "上次使用 ${shortTime(lastUsedAt)}", "Last used ${shortTime(lastUsedAt)}"),
                    fontSize = 11.sp,
                    color = palette.inkMuted
                )
            }
            Icon(if (open) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(20.dp))
        }
        if (open) {
            if (plainText != null) {
                Surface(shape = RoundedCornerShape(10.dp), color = palette.chipSurface, modifier = Modifier.fillMaxWidth()) {
                    SelectionContainer { Text(plainText, fontSize = 13.sp, fontFamily = FontFamily.Monospace, color = palette.inkPrimary, modifier = Modifier.padding(10.dp)) }
                }
                SettingsHint(settingsText(lang, "30 秒后自动隐藏", "Hides itself after 30 seconds"))
            }
            SettingsFlow {
                if (plainText == null) {
                    SettingsAction(revealLabel, onReveal, icon = Icons.Rounded.Visibility)
                } else {
                    SettingsAction(settingsText(lang, "复制", "Copy"), { onCopy(plainText) }, icon = Icons.Rounded.ContentCopy)
                    SettingsAction(settingsText(lang, "隐藏", "Hide"), onHide, icon = Icons.Rounded.VisibilityOff)
                }
                SettingsAction(settingsText(lang, "修改", "Edit"), onEdit, icon = Icons.Rounded.Edit)
                SettingsAction(settingsText(lang, "删除", "Delete"), onRemove, icon = Icons.Rounded.DeleteOutline, danger = true)
            }
            extra()
        }
    }
}

@Composable
private fun VaultPasswordDialog(vm: DragonClawViewModel, target: VaultAsk, lang: String, onDismiss: () -> Unit, onShown: (String) -> Unit) {
    val palette = LocalDragonClawPalette.current
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = palette.cardSurface,
        title = { Text(settingsText(lang, "确认是你本人", "Confirm it is you"), color = palette.inkPrimary, fontSize = 17.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SettingsHint(settingsText(lang, "输入 Dragon Claw 的登录密码，查看“${target.name}”。", "Enter your Dragon Claw password to see \"${target.name}\"."))
                SettingsField(settingsText(lang, "登录密码", "Password"), password, { password = it }, secret = true)
                SettingsNotice(error, isError = true)
            }
        },
        confirmButton = {
            SettingsDialogButton(settingsText(lang, "查看", "Show"), enabled = password.isNotEmpty() && !busy) {
                busy = true
                val fail = { message: String -> busy = false; error = message }
                if (target.isLogin) vm.sdk.revealVaultLogin(vm.token, target.id, password, onShown, fail)
                else vm.sdk.revealVaultSecret(vm.token, target.id, password, onShown, fail)
            }
        },
        dismissButton = {
            SettingsDialogButton(settingsText(lang, "取消", "Cancel"), enabled = !busy, quiet = true, onClick = onDismiss)
        }
    )
}

@Composable
private fun VaultEditDialog(vm: DragonClawViewModel, target: VaultEdit, lang: String, onDismiss: () -> Unit, onSaved: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    val id = target.login?.id ?: target.secret?.id ?: ""
    val isNew = id.isEmpty()
    var name by remember { mutableStateOf(target.login?.username ?: target.secret?.name ?: "") }
    var url by remember { mutableStateOf("") }
    var value by remember { mutableStateOf("") }
    var label by remember { mutableStateOf(target.login?.label ?: target.secret?.label ?: "") }
    var category by remember { mutableStateOf(target.secret?.category ?: "api_key") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val ready = name.isNotBlank() && (!isNew || value.isNotEmpty()) && (!target.isLogin || !isNew || url.isNotBlank())
    // In the label, because a placeholder only shows once the field is tapped.
    val keepHint = if (isNew) "" else settingsText(lang, "（不改就留空）", " (leave blank to keep)")
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = palette.cardSurface,
        title = {
            Text(
                when {
                    target.isLogin && isNew -> settingsText(lang, "添加网站登录", "Add login")
                    target.isLogin -> target.login!!.host
                    isNew -> settingsText(lang, "添加密钥", "Add secret")
                    else -> target.secret!!.name
                },
                color = palette.inkPrimary,
                fontSize = 17.sp
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                if (target.isLogin) {
                    if (isNew) SettingsField(settingsText(lang, "网址", "Site address"), url, { url = it }, placeholder = "example.com/login")
                    SettingsField(settingsText(lang, "用户名", "Username"), name, { name = it })
                    SettingsField(settingsText(lang, "密码", "Password") + keepHint, value, { value = it }, secret = true)
                } else {
                    if (isNew) SettingsField(settingsText(lang, "名称（字母、数字和 _ . -）", "Name (letters, digits and _ . -)"), name, { name = it }, placeholder = "GITHUB_TOKEN")
                    SettingsFlow(rowGap = 0.dp) {
                        listOf("api_key", "token", "cert", "other").forEach { item ->
                            SettingsChip(secretCategoryName(item, lang), category == item) { category = item }
                        }
                    }
                    SettingsField(settingsText(lang, "内容", "Value") + keepHint, value, { value = it }, secret = category != "cert", singleLine = category != "cert")
                }
                SettingsField(settingsText(lang, "备注（可以不填）", "Note (optional)"), label, { label = it })
                SettingsNotice(error, isError = true)
            }
        },
        confirmButton = {
            SettingsDialogButton(settingsText(lang, "保存", "Save"), enabled = ready && !busy) {
                busy = true
                val fail = { message: String -> busy = false; error = message }
                if (target.isLogin) vm.sdk.saveVaultLogin(vm.token, id, url, name, value, label, onSaved, fail)
                else vm.sdk.saveVaultSecret(vm.token, id, name, value, category, label, onSaved, fail)
            }
        },
        dismissButton = {
            SettingsDialogButton(settingsText(lang, "取消", "Cancel"), enabled = !busy, quiet = true, onClick = onDismiss)
        }
    )
}

// MARK: - Agent tools, Skills & MCP

@Composable
fun AgentToolsModalSheet(vm: DragonClawViewModel, onDismiss: () -> Unit) {
    val lang = vm.language
    val isAdmin = vm.role == "admin" || vm.isSuper
    var tab by remember { mutableIntStateOf(0) }
    var skills by remember { mutableStateOf<List<ManagedSkillItem>?>(null) }
    var catalog by remember { mutableStateOf<AgentToolCatalog?>(null) }
    var servers by remember { mutableStateOf<McpServersResponse?>(null) }
    var query by remember { mutableStateOf("") }
    var openGroup by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    fun load(which: Int) {
        error = null
        val fail = { message: String -> error = message; busy = "" }
        when (which) {
            0 -> vm.sdk.fetchManagedSkills(vm.token, onSuccess = { skills = it; busy = "" }, onError = fail)
            1 -> vm.sdk.fetchAgentToolCatalog(vm.token, onSuccess = { catalog = it; busy = "" }, onError = fail)
            else -> vm.sdk.fetchMcpServers(vm.token, onSuccess = { servers = it; busy = "" }, onError = fail)
        }
    }
    LaunchedEffect(tab) { load(tab) }

    SettingsSheet(settingsText(lang, "智能体工具", "Agent Tools"), lang, onDismiss, onRefresh = { load(tab) }, header = {
        SettingsTabs(listOf(settingsText(lang, "技能", "Skills"), settingsText(lang, "工具", "Tools"), "MCP"), tab) { tab = it; query = "" }
        SettingsNotice(error, isError = true)
    }) {
        when (tab) {
            0 -> {
                val list = skills
                if (list == null) { if (error == null) SettingsLoading(); return@SettingsSheet }
                if (list.isEmpty()) { SettingsHint(settingsText(lang, "还没有可用的技能。", "No Skills available yet.")); return@SettingsSheet }
                SettingsHint(
                    if (isAdmin) settingsText(lang, "关掉的技能不会出现在对话里，内容还在，随时可以再打开。", "Skills that are off do not appear in chats. Their content is kept and they can be turned on again.")
                    else settingsText(lang, "这些是你在对话里能用的技能。", "These are the Skills you can use in chats.")
                )
                if (list.size > 5) SettingsSearch(query, { query = it }, settingsText(lang, "搜索技能", "Search Skills"))
                val found = list.filter { query.isBlank() || "${it.id} ${it.name} ${it.nameEn} ${it.description}".contains(query.trim(), ignoreCase = true) }
                if (found.isEmpty()) SettingsHint(settingsText(lang, "没有找到。", "Nothing found."))
                found.forEach { skill ->
                    SwitchCard(
                        lead = skill.icon.ifBlank { "🧩" },
                        title = skill.title(lang),
                        summary = skill.summary(lang),
                        pill = if (skill.shared) settingsText(lang, "平台公共", "Shared") else "",
                        checked = !skill.hidden,
                        enabled = isAdmin && busy.isEmpty(),
                        busy = busy == "skill:${skill.id}",
                        showSwitch = isAdmin
                    ) { next ->
                        busy = "skill:${skill.id}"
                        error = null
                        vm.sdk.setSkillEnabled(vm.token, skill.id, next, onSuccess = {
                            skills = skills?.map { if (it.id == skill.id) it.copy(hidden = !next) else it }
                            busy = ""
                            vm.loadSkills()
                        }, onError = { error = it; busy = "" })
                    }
                }
            }
            1 -> {
                val data = catalog
                if (data == null) { if (error == null) SettingsLoading(); return@SettingsSheet }
                SettingsHint(
                    if (data.manage) settingsText(lang, "开关决定团队账号能不能用；你自己始终可以用全部工具。改动从下一轮对话开始生效。", "Switches decide what team accounts may use. You can always use every tool. Changes apply from the next turn.")
                    else settingsText(lang, "这些是你的账号在对话里能用的工具。", "These are the tools your account can use in chats.")
                )
                data.groups.forEach { group -> ToolGroupCard(group, data.manage, lang, openGroup == group.id, busy, onOpen = { openGroup = if (openGroup == group.id) "" else group.id }) { scope, id, next ->
                    busy = "$scope:$id"
                    error = null
                    vm.sdk.setAgentToolAccess(vm.token, scope, id, next, onSuccess = { load(1) }, onError = { error = it; busy = "" })
                } }
            }
            else -> {
                val data = servers
                if (data == null) { if (error == null) SettingsLoading(); return@SettingsSheet }
                if (data.servers.isEmpty()) SettingsHint(settingsText(lang, "还没有 MCP 服务。", "No MCP servers yet."))
                data.servers.forEach { server ->
                    fun replace(next: McpServerItem) { servers = servers?.let { it.copy(servers = it.servers.map { item -> if (item.id == next.id) next else item }) }; busy = "" }
                    McpServerCard(server, data.manage, lang, busy,
                        onEnabled = { next -> busy = "mcp:${server.id}"; error = null; vm.sdk.setMcpServerEnabled(vm.token, server.id, next, onSuccess = ::replace, onError = { error = it; busy = "" }) },
                        onTest = { busy = "test:${server.id}"; error = null; vm.sdk.testMcpServer(vm.token, server.id, onSuccess = ::replace, onError = { error = it; busy = "" }) }
                    )
                }
                if (data.manage) FullWebLink(settingsText(lang, "添加或修改 MCP 服务（网页完整版）", "Add or edit MCP servers (web)")) { onDismiss(); vm.openWebSettings("agentTools") }
            }
        }
    }
}

@Composable
private fun SwitchCard(
    lead: String,
    title: String,
    summary: String,
    pill: String,
    checked: Boolean,
    enabled: Boolean,
    busy: Boolean,
    showSwitch: Boolean,
    onChange: (Boolean) -> Unit
) {
    val palette = LocalDragonClawPalette.current
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(lead, fontSize = 20.sp, modifier = Modifier.width(32.dp))
            Column(Modifier.weight(1f).padding(end = 10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = if (checked) palette.inkPrimary else palette.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    if (pill.isNotEmpty()) SettingsPill(pill, palette.info)
                }
                if (summary.isNotBlank()) Text(summary, fontSize = 11.5.sp, lineHeight = 16.sp, color = palette.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = palette.accentStrong)
            else if (showSwitch) SettingsSwitch(title, checked, enabled, onChange)
        }
    }
}

@Composable
private fun ToolGroupCard(
    group: AgentToolGroup,
    manage: Boolean,
    lang: String,
    open: Boolean,
    busy: String,
    onOpen: () -> Unit,
    onAccess: (scope: String, id: String, enabled: Boolean) -> Unit
) {
    val palette = LocalDragonClawPalette.current
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).clickable(onClick = onOpen).padding(vertical = 4.dp)) {
                Icon(if (open) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(6.dp))
                Column {
                    Text(group.label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                    Text(listOf(settingsText(lang, "${group.tools.size} 个工具", "${group.tools.size} tools"), group.note).filter { it.isNotBlank() }.joinToString(" · "), fontSize = 11.5.sp, color = palette.inkMuted)
                }
            }
            when {
                busy == "group:${group.id}" -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = palette.accentStrong)
                manage -> SettingsSwitch(settingsText(lang, "向团队开放 ${group.label}", "Share ${group.label} with teams"), group.enabled, busy.isEmpty()) { onAccess("group", group.id, it) }
            }
        }
        if (open) group.tools.forEach { tool ->
            HorizontalDivider(color = palette.hairLine)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(end = 10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(tool.name, fontSize = 12.5.sp, fontFamily = FontFamily.Monospace, color = palette.inkPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        if (tool.kindLabel.isNotBlank()) Text(tool.kindLabel, fontSize = 10.5.sp, color = if (tool.kind == "read") palette.inkMuted else palette.warning)
                    }
                    if (tool.summary.isNotBlank()) Text(tool.summary, fontSize = 11.5.sp, lineHeight = 16.sp, color = palette.inkMuted)
                }
                when {
                    busy == "tool:${tool.name}" -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = palette.accentStrong)
                    manage -> SettingsSwitch(tool.name, group.enabled && tool.enabled, group.enabled && busy.isEmpty()) { onAccess("tool", tool.name, it) }
                }
            }
        }
    }
}

@Composable
private fun McpServerCard(server: McpServerItem, manage: Boolean, lang: String, busy: String, onEnabled: (Boolean) -> Unit, onTest: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    val (label, color) = when {
        !server.enabled || server.status == "disabled" -> settingsText(lang, "已停用", "Off") to palette.inkMuted
        server.status == "ready" -> settingsText(lang, "已连接", "Connected") to palette.accentStrong
        server.status == "error" -> settingsText(lang, "连接失败", "Failed") to palette.danger
        server.status == "connecting" -> settingsText(lang, "连接中", "Connecting") to palette.warning
        else -> settingsText(lang, "用到时再连接", "Connects when needed") to palette.inkMuted
    }
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(server.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    SettingsPill(label, color)
                }
                val facts = listOf(
                    if (server.tools.isNotEmpty()) settingsText(lang, "${server.tools.size} 个工具", "${server.tools.size} tools") else "",
                    if (server.trusted) settingsText(lang, "只读，不用审批", "Read-only, no approval") else settingsText(lang, "每次调用要审批", "Asks before each call")
                )
                Text(facts.filter { it.isNotBlank() }.joinToString(" · "), fontSize = 11.5.sp, color = palette.inkMuted)
            }
            when {
                busy == "mcp:${server.id}" -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = palette.accentStrong)
                manage -> SettingsSwitch(server.name, server.enabled, busy.isEmpty(), onEnabled)
            }
        }
        if (server.error.isNotBlank()) SettingsNotice(server.error, isError = true)
        if (manage && server.enabled) SettingsAction(settingsText(lang, "测试连接", "Test"), onTest, enabled = busy.isEmpty(), busy = busy == "test:${server.id}")
    }
}

// MARK: - Channels & approval push (super admin)

@Composable
fun ChannelsModalSheet(vm: DragonClawViewModel, onDismiss: () -> Unit) {
    val lang = vm.language
    val statuses = remember { mutableStateMapOf<String, ChannelStatusItem>() }
    val tests = remember { mutableStateMapOf<String, ChannelTestResponse>() }
    val errors = remember { mutableStateMapOf<String, String>() }
    var busy by remember { mutableStateOf("") }
    var turnOff by remember { mutableStateOf("") }

    fun load() {
        listOf("weixin", "welink").forEach { channel ->
            vm.sdk.fetchChannelStatus(vm.token, channel, onSuccess = { statuses[channel] = it; errors.remove(channel) }, onError = { errors[channel] = it })
        }
    }
    fun enable(channel: String, next: Boolean) {
        busy = "enable:$channel"
        tests.remove(channel)
        vm.sdk.setChannelEnabled(vm.token, channel, next, onSuccess = { statuses[channel] = it; errors.remove(channel); busy = "" }, onError = { errors[channel] = it; busy = "" })
    }
    LaunchedEffect(Unit) { while (true) { load(); delay(15_000L) } }

    SettingsSheet(settingsText(lang, "微信与 WeLink", "WeChat & WeLink"), lang, onDismiss, onRefresh = ::load) {
        listOf("weixin" to settingsText(lang, "微信助理", "WeChat assistant"), "welink" to settingsText(lang, "WeLink 助理", "WeLink assistant")).forEach { (channel, title) ->
            ChannelCard(
                title = title,
                channel = channel,
                status = statuses[channel],
                error = errors[channel],
                test = tests[channel],
                lang = lang,
                busy = busy,
                onEnabled = { if (it) enable(channel, true) else turnOff = channel },
                onRestart = {
                    busy = "restart:$channel"
                    vm.sdk.restartChannel(vm.token, channel, onSuccess = { statuses[channel] = it; busy = "" }, onError = { errors[channel] = it; busy = "" })
                },
                onTest = {
                    busy = "test:$channel"
                    tests.remove(channel)
                    vm.sdk.testChannel(vm.token, channel, onSuccess = { tests[channel] = it; busy = ""; load() }, onError = { errors[channel] = it; busy = "" })
                },
                onSetUp = { onDismiss(); vm.openWebSettings("channels") }
            )
        }
        ApprovalPushCard(vm)
        FullWebLink(settingsText(lang, "扫码登录、谁能提问、群发等（网页完整版）", "QR sign-in, who may ask, broadcasts and more (web)")) { onDismiss(); vm.openWebSettings("channels") }
    }

    if (turnOff.isNotEmpty()) {
        val channel = turnOff
        val name = if (channel == "weixin") settingsText(lang, "微信助理", "the WeChat assistant") else settingsText(lang, "WeLink 助理", "the WeLink assistant")
        SettingsConfirm(
            title = settingsText(lang, "停用$name？", "Turn off $name?"),
            text = settingsText(lang, "停用后，大家在那边发的消息不会有人回，审批和提醒也推送不过去。登录信息会保留。", "Messages sent there will not be answered, and approvals and reminders will not be delivered. The sign-in is kept."),
            confirm = settingsText(lang, "停用", "Turn off"),
            lang = lang,
            onDismiss = { turnOff = "" },
            onConfirm = { enable(channel, false) }
        )
    }
}

@Composable
private fun ChannelCard(
    title: String,
    channel: String,
    status: ChannelStatusItem?,
    error: String?,
    test: ChannelTestResponse?,
    lang: String,
    busy: String,
    onEnabled: (Boolean) -> Unit,
    onRestart: () -> Unit,
    onTest: () -> Unit,
    onSetUp: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(if (channel == "weixin") Icons.Rounded.Chat else Icons.Rounded.Forum, contentDescription = null, tint = palette.accentStrong, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = palette.inkPrimary)
                val (label, color) = when {
                    status == null -> settingsText(lang, "正在读取…", "Loading…") to palette.inkMuted
                    status.disabledByIntranet -> settingsText(lang, "这个网络里用不了", "Not available on this network") to palette.warning
                    !status.configured -> settingsText(lang, "还没设置", "Not set up") to palette.inkMuted
                    !status.enabled -> settingsText(lang, "已停用", "Off") to palette.inkMuted
                    status.connected -> settingsText(lang, "在线", "Online") to palette.accentStrong
                    status.runtime.state in listOf("starting", "reconnecting", "connecting") -> settingsText(lang, "正在连接", "Connecting") to palette.warning
                    else -> settingsText(lang, "没连上", "Offline") to palette.danger
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(7.dp).background(color, CircleShape))
                    Spacer(Modifier.width(6.dp))
                    Text(label, fontSize = 12.sp, color = palette.inkSecondary)
                }
            }
            when {
                busy == "enable:$channel" -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = palette.accentStrong)
                status?.configured == true && !status.disabledByIntranet -> SettingsSwitch(title, status.enabled, busy.isEmpty(), onEnabled)
            }
        }
        if (status != null) {
            val facts = buildList {
                if (channel == "weixin" && status.connected) QuotaTrend.parseIsoMillis(status.lastPollAt)?.let { add(settingsText(lang, "上次检查消息 ${shortTime(it)}", "Last checked for messages ${shortTime(it)}")) }
                status.summary?.takeIf { it.users + it.groups > 0 }?.let {
                    add(settingsText(lang, "${it.users} 个联系人", "${it.users} contacts"))
                    if (it.groups > 0) add(settingsText(lang, "${it.groups} 个群", "${it.groups} groups"))
                }
            }
            if (facts.isNotEmpty()) SettingsHint(facts.joinToString(" · "))
            if (status.stale) SettingsHint(settingsText(lang, "设置改过了，重新连接后生效。", "Settings changed. Reconnect to apply them."))
            if (status.disabledByIntranet) SettingsHint(status.problem) else SettingsNotice(status.problem, isError = true)
        }
        SettingsNotice(error, isError = true)
        test?.steps?.forEach { step ->
            Row(verticalAlignment = Alignment.Top) {
                Icon(if (step.ok) Icons.Rounded.CheckCircle else Icons.Rounded.Error, contentDescription = null, tint = if (step.ok) palette.accentStrong else palette.danger, modifier = Modifier.padding(top = 1.dp).size(15.dp))
                Spacer(Modifier.width(7.dp))
                Text(listOf(step.label, step.detail).filter { it.isNotBlank() }.joinToString("："), fontSize = 12.sp, lineHeight = 17.sp, color = palette.inkSecondary)
            }
        }
        if (status != null && !status.disabledByIntranet) {
            if (!status.configured) {
                SettingsAction(settingsText(lang, "去设置", "Set up"), onSetUp, icon = Icons.AutoMirrored.Rounded.OpenInNew)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (status.enabled) SettingsAction(settingsText(lang, "重新连接", "Reconnect"), onRestart, enabled = busy.isEmpty(), busy = busy == "restart:$channel")
                    SettingsAction(settingsText(lang, "测试", "Test"), onTest, enabled = busy.isEmpty(), busy = busy == "test:$channel")
                }
                if (busy == "test:$channel") SettingsHint(settingsText(lang, "最多要等 40 秒。", "This can take up to 40 seconds."))
            }
        }
    }
}

@Composable
private fun ApprovalPushCard(vm: DragonClawViewModel) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    var overview by remember { mutableStateOf<ApprovalPushOverview?>(null) }
    var draft by remember { mutableStateOf(ApprovalPushSettings()) }
    var saved by remember { mutableStateOf(ApprovalPushSettings()) }
    var busy by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        vm.sdk.fetchApprovalPushSettings(vm.token, onSuccess = { overview = it; draft = it.settings; saved = it.settings }, onError = { error = it })
    }
    fun save(next: ApprovalPushSettings) {
        busy = "save"
        error = null
        notice = null
        vm.sdk.saveApprovalPushSettings(vm.token, next, onSuccess = { draft = it; saved = it; busy = ""; notice = settingsText(lang, "已保存", "Saved") }, onError = { error = it; busy = "" })
    }

    SettingsHeading(settingsText(lang, "审批推送", "Approval push"))
    SettingsCard {
        val data = overview
        if (data == null) {
            if (error == null) SettingsLoading() else SettingsNotice(error, isError = true)
            return@SettingsCard
        }
        val current = data.channels.firstOrNull { it.channel == draft.channel }
        SettingsToggle(
            title = settingsText(lang, "没人处理时推送给我选的人", "Notify the people I choose when nobody responds"),
            hint = settingsText(lang, "智能体要执行敏感操作时会等你批准。对方回复“批准 码”就能放行。", "Agents wait for approval before sensitive actions. Replying \"approve CODE\" lets them continue."),
            checked = draft.enabled,
            enabled = data.canConfigure && busy.isEmpty() && (draft.enabled || data.channels.any { it.ok }),
            onChange = { next ->
                // Turning off needs nothing else, so it is saved at once.
                if (!next) save(saved.copy(enabled = false)) else draft = draft.copy(enabled = true)
            }
        )
        if (data.channels.none { it.ok } && !draft.enabled) {
            SettingsHint(settingsText(lang, "先连上微信或 WeLink，才能推送。", "Connect WeChat or WeLink first."))
        }
        if (draft.enabled) {
            HorizontalDivider(color = palette.hairLine)
            SettingsFlow(rowGap = 0.dp) {
                data.channels.forEach { item ->
                    SettingsChip(item.title(lang), item.channel == draft.channel, enabled = item.ok || item.channel == draft.channel) {
                        draft = draft.copy(channel = item.channel, targets = if (item.channel == saved.channel) saved.targets else emptyList())
                    }
                }
            }
            if (current?.ok == false) SettingsNotice(current.reason, isError = true)
            else if (current?.canReply == false) SettingsHint(settingsText(lang, "这个方式只能提醒，不能直接回复批准。", "This way only reminds; it cannot be approved by reply."))
            Text(settingsText(lang, "发给", "Send to"), fontSize = 12.sp, color = palette.inkMuted)
            if (draft.targets.isEmpty()) SettingsHint(settingsText(lang, "还没选人", "Nobody chosen yet"))
            draft.targets.forEach { target ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (target.kind == "group") Icons.Rounded.Group else Icons.Rounded.Person, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(17.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(target.name.ifBlank { target.id }, fontSize = 13.sp, color = palette.inkPrimary, modifier = Modifier.weight(1f))
                    IconButton(onClick = { draft = draft.copy(targets = draft.targets - target) }, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Rounded.Close, contentDescription = settingsText(lang, "移除", "Remove"), tint = palette.inkMuted, modifier = Modifier.size(16.dp))
                    }
                }
            }
            SettingsAction(settingsText(lang, "选择联系人", "Choose people"), { picking = true }, icon = Icons.Rounded.PersonAdd)
            Text(settingsText(lang, "多久没人处理再推送", "Push after"), fontSize = 12.sp, color = palette.inkMuted)
            SettingsFlow(rowGap = 0.dp) {
                data.delays.forEach { seconds ->
                    val label = when {
                        seconds == 0 -> settingsText(lang, "马上", "At once")
                        seconds < 60 -> settingsText(lang, "$seconds 秒", "$seconds s")
                        else -> settingsText(lang, "${seconds / 60} 分钟", "${seconds / 60} min")
                    }
                    SettingsChip(label, draft.delaySec == seconds) { draft = draft.copy(delaySec = seconds) }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val ready = draft.targets.isNotEmpty() && current?.ok == true && busy.isEmpty()
                SettingsAction(settingsText(lang, "保存", "Save"), { save(draft) }, enabled = ready && draft != saved, busy = busy == "save", primary = true)
                SettingsAction(settingsText(lang, "发一条测试", "Send a test"), {
                    busy = "test"
                    error = null
                    notice = null
                    vm.sdk.testApprovalPush(vm.token, draft, onSuccess = { result ->
                        busy = ""
                        val failed = result.results.filter { !it.ok }
                        if (failed.isEmpty()) notice = settingsText(lang, "已发给 ${result.sent} 个", "Sent to ${result.sent}")
                        else error = failed.joinToString("\n") { "${it.name.ifBlank { it.id }}：${it.error}" }
                    }, onError = { error = it; busy = "" })
                }, enabled = ready, busy = busy == "test")
            }
        }
        data.lastPush?.let { last ->
            val time = shortTime(QuotaTrend.parseIsoMillis(last.at))
            SettingsHint(if (last.ok) settingsText(lang, "上次推送 $time，成功", "Last push $time, delivered") else settingsText(lang, "上次推送 $time，失败：${last.error}", "Last push $time failed: ${last.error}"))
        }
        SettingsNotice(error, isError = true)
        SettingsNotice(notice)
    }

    if (picking) {
        TargetPickerDialog(
            vm = vm,
            channel = draft.channel,
            selected = draft.targets,
            lang = lang,
            onDismiss = { picking = false },
            onDone = { draft = draft.copy(targets = it); picking = false }
        )
    }
}

@Composable
private fun TargetPickerDialog(
    vm: DragonClawViewModel,
    channel: String,
    selected: List<ApprovalPushTarget>,
    lang: String,
    onDismiss: () -> Unit,
    onDone: (List<ApprovalPushTarget>) -> Unit
) {
    val palette = LocalDragonClawPalette.current
    var query by remember { mutableStateOf("") }
    var items by remember { mutableStateOf<List<ChannelTargetItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var chosen by remember { mutableStateOf(selected) }
    LaunchedEffect(query) {
        if (query.isNotEmpty()) delay(250L)
        // The personal WeLink account has no contact list of its own; it uses the assistant's.
        vm.sdk.fetchChannelTargets(
            token = vm.token,
            channel = if (channel == "weixin") "weixin" else "welink",
            kind = if (channel == "weixin") "user" else "",
            query = query.trim(),
            pushableOnly = channel != "welink-cli",
            onSuccess = { items = it; error = null },
            onError = { error = it }
        )
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.cardSurface,
        title = { Text(settingsText(lang, "审批发给谁", "Who gets approvals"), color = palette.inkPrimary, fontSize = 17.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SettingsSearch(query, { query = it }, settingsText(lang, "搜索名字", "Search by name"))
                SettingsNotice(error, isError = true)
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    val list = items
                    if (list == null) { if (error == null) SettingsLoading() }
                    else if (list.isEmpty()) SettingsHint(settingsText(lang, "没有可以推送的人。对方要先和助理说过一次话。", "Nobody to notify. A person has to message the assistant once first."))
                    else list.forEach { item ->
                        val target = ApprovalPushTarget(item.kind, item.id, item.name)
                        val on = chosen.any { it.key == item.key }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(enabled = on || chosen.size < 20) {
                                chosen = if (on) chosen.filter { it.key != item.key } else chosen + target
                            }
                        ) {
                            Checkbox(checked = on, onCheckedChange = null, modifier = Modifier.padding(10.dp))
                            Text(item.name.ifBlank { item.id }, fontSize = 13.5.sp, color = palette.inkPrimary, modifier = Modifier.weight(1f))
                            if (item.kind == "group") Text(settingsText(lang, "群", "Group"), fontSize = 11.sp, color = palette.inkMuted)
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onDone(chosen) }) { Text(settingsText(lang, "选好了（${chosen.size}）", "Done (${chosen.size})"), color = palette.accentStrong) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(settingsText(lang, "取消", "Cancel"), color = palette.inkMuted) }
        }
    )
}
