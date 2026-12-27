package com.example.newapp.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.newapp.services.AppUpdateController
import com.example.newapp.services.AppUpdateController.Phase
import com.example.newapp.ui.theme.LocalDragonClawPalette

@Composable
fun AppUpdateDialog(updates: AppUpdateController, lang: String) {
    val release = updates.release
    if (!updates.dialogOpen || release == null) return
    val palette = LocalDragonClawPalette.current
    fun tr(zh: String, en: String) = if (lang == "en") en else zh
    val phase = updates.phase
    AlertDialog(
        onDismissRequest = { if (phase != Phase.Downloading) updates.dismiss() },
        containerColor = palette.cardSurface,
        titleContentColor = palette.inkPrimary,
        textContentColor = palette.inkPrimary,
        title = {
            Text(
                when (phase) {
                    Phase.NeedsReinstall -> tr("这次需要重新安装", "Reinstall needed")
                    Phase.NeedsPermission -> tr("还差一步", "One more step")
                    else -> tr("发现新版本 ${release.version}", "Version ${release.version} is available")
                },
                fontSize = 18.sp
            )
        },
        text = {
            Column(Modifier.fillMaxWidth().heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                val message = when (phase) {
                    Phase.NeedsReinstall -> tr(
                        "新版本的签名和现在安装的不一样，手机不允许直接覆盖。\n\n1. 点“用浏览器下载”，等安装包下载完\n2. 卸载现在的应用\n3. 打开下载好的安装包安装，再登录一次\n\n对话都保存在服务器上，不会丢。",
                        "The new version is signed with a different key, so it cannot replace this app directly.\n\n1. Tap Download in browser and wait for the file\n2. Uninstall this app\n3. Open the downloaded file to install, then sign in again\n\nYour conversations are kept on the server."
                    )
                    Phase.NeedsPermission -> tr("安装包已下载好。请在下一页允许本应用“安装未知应用”，返回后会自动继续。", "The update is downloaded. On the next screen, allow this app to install apps. It continues when you come back.")
                    Phase.Failed -> tr("下载没有完成，请检查网络后重试，或用浏览器下载。", "The download did not finish. Check your connection and try again, or download in the browser.")
                    Phase.Downloading -> tr("正在下载 ${(updates.progress * 100).toInt()}%", "Downloading ${(updates.progress * 100).toInt()}%")
                    else -> release.notes.ifBlank { tr("点“更新”下载并安装。", "Tap Update to download and install.") }
                }
                Text(message, fontSize = 14.sp, lineHeight = 21.sp, color = palette.inkPrimary)
                if (phase == Phase.Downloading) {
                    Spacer(Modifier.height(14.dp))
                    LinearProgressIndicator(progress = { updates.progress }, color = palette.accentStrong, trackColor = palette.hairLine, modifier = Modifier.fillMaxWidth())
                }
            }
        },
        confirmButton = {
            val (label, action) = when (phase) {
                Phase.Downloading -> tr("取消", "Cancel") to updates::cancelDownload
                Phase.NeedsReinstall -> tr("用浏览器下载", "Download in browser") to updates::openInBrowser
                Phase.NeedsPermission -> tr("去允许", "Allow") to updates::openInstallPermission
                Phase.Failed -> tr("重试", "Try again") to updates::download
                else -> tr("更新", "Update") to updates::download
            }
            TextButton(onClick = { action() }) { Text(label, color = palette.accentStrong) }
        },
        dismissButton = if (phase == Phase.Downloading) null else ({
            if (phase == Phase.Failed) TextButton(onClick = { updates.openInBrowser() }) { Text(tr("用浏览器下载", "Use browser"), color = palette.inkMuted) }
            TextButton(onClick = { updates.dismiss() }) { Text(tr("稍后", "Later"), color = palette.inkMuted) }
        })
    )
}
