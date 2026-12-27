package com.example.newapp.services

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import com.example.newapp.BuildConfig
import com.example.newapp.shared.AppContext
import com.example.newapp.shared.SettingsManager
import com.example.newapp.shared.util.AppRelease
import com.example.newapp.shared.util.AppUpdate
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * In-app update: looks for a newer APK on GitHub (at most once a day by itself), downloads it, checks its
 * SHA-256 and signature, then hands it to the system installer. Android only.
 */
class AppUpdateController(private val settings: SettingsManager, private val scope: CoroutineScope) {
    enum class Phase { Idle, Checking, UpToDate, Available, Downloading, NeedsPermission, NeedsReinstall, Failed }

    var phase by mutableStateOf(Phase.Idle)
        private set
    var release by mutableStateOf<AppRelease?>(null)
        private set
    var progress by mutableStateOf(0f)
        private set
    var dialogOpen by mutableStateOf(false)
        private set

    /** False for local builds and for APKs signed with a throwaway key: those can never be updated in place. */
    val available: Boolean = BuildConfig.IN_APP_UPDATE && !BuildConfig.DEBUG

    private var job: Job? = null
    private var readyFile: File? = null
    private val context: Context get() = AppContext.context

    /** Coming to the foreground: continue after the install permission was granted, otherwise the daily check. */
    fun onForeground() {
        val file = readyFile
        if (phase == Phase.NeedsPermission && file != null && canInstall()) return install(file)
        if (!available || dialogOpen || phase !in setOf(Phase.Idle, Phase.UpToDate, Phase.Available, Phase.Failed)) return
        val last = settings.getString(KEY_CHECKED_AT, "0").toLongOrNull() ?: 0L
        if (System.currentTimeMillis() - last !in 0 until CHECK_INTERVAL_MS) check(manual = false)
    }

    fun check(manual: Boolean) {
        if (phase == Phase.Checking || phase == Phase.Downloading) {
            if (manual) dialogOpen = phase == Phase.Downloading
            return
        }
        phase = Phase.Checking
        job = scope.launch {
            try {
                val found = withContext(Dispatchers.IO) {
                    AppUpdate.findUpdate(open(AppUpdate.LATEST_RELEASE_API).use { it.inputStream.bufferedReader().readText() }, settings.getAppVersionName())
                }
                // With an update waiting, look again on the next start until the user has answered the dialog.
                if (found == null) rememberChecked()
                release = found
                phase = if (found == null) Phase.UpToDate else Phase.Available
                val resume = found != null && settings.getString(KEY_AWAITING_PERMISSION, "") == found.version && canInstall()
                settings.saveString(KEY_AWAITING_PERMISSION, "")
                dialogOpen = found != null && (manual || resume || settings.getString(KEY_SKIPPED, "") != found.version)
                if (resume) download() // the APK is already there, so this goes straight to the installer
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // GitHub 连不上：自动检查不打扰，下次回到前台再试
                phase = if (manual) Phase.Failed else if (release != null) Phase.Available else Phase.Idle
            }
        }
    }

    fun openDialog() { if (release != null) dialogOpen = true }

    /** "Later": this version no longer pops up by itself; the settings row keeps showing it. */
    fun dismiss() {
        dialogOpen = false
        release?.let { settings.saveString(KEY_SKIPPED, it.version) }
        rememberChecked()
        if (phase == Phase.Failed) phase = Phase.Available
    }

    fun cancelDownload() {
        job?.cancel()
        phase = Phase.Available
    }

    fun download() {
        val target = release ?: return
        if (phase == Phase.Downloading) return
        phase = Phase.Downloading
        progress = 0f
        job = scope.launch {
            try {
                val file = withContext(Dispatchers.IO) { fetch(target) }
                if (withContext(Dispatchers.IO) { signedDifferently(file) }) {
                    file.delete()
                    phase = Phase.NeedsReinstall
                } else install(file)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                phase = Phase.Failed
            }
        }
    }

    fun openInstallPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        start(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
    }

    /** The old app must be removed first, so the APK has to come from the browser and outlive it. */
    fun openInBrowser() {
        release?.let { start(Intent(Intent.ACTION_VIEW, Uri.parse(it.apkUrl))) }
    }

    private fun rememberChecked() = settings.saveString(KEY_CHECKED_AT, System.currentTimeMillis().toString())

    private fun canInstall() = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    private fun install(file: File) {
        readyFile = file
        if (!canInstall()) {
            phase = Phase.NeedsPermission
            dialogOpen = true
            // Some Android versions close the app when the permission is switched on: pick up from here on the next start.
            release?.let { settings.saveString(KEY_AWAITING_PERMISSION, it.version) }
            return
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        phase = Phase.Available
        start(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    }

    private fun start(intent: Intent) {
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            phase = Phase.Failed
        }
    }

    private suspend fun fetch(target: AppRelease): File {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val file = File(dir, target.apkName)
        dir.listFiles()?.forEach { if (it != file) it.delete() }
        if (target.sha256.isNotEmpty() && file.exists() && sha256(file) == target.sha256) return file
        val part = File(dir, "${target.apkName}.part")
        val hash = MessageDigest.getInstance("SHA-256")
        var received = 0L
        try {
            open(target.apkUrl).use { connection ->
                val total = target.size.takeIf { it > 0 } ?: connection.contentLength.toLong()
                connection.inputStream.use { input ->
                    part.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            val count = input.read(buffer)
                            if (count < 0) break
                            output.write(buffer, 0, count)
                            hash.update(buffer, 0, count)
                            received += count
                            if (total > 0) progress = (received.toFloat() / total).coerceIn(0f, 1f)
                        }
                    }
                }
            }
            val sizeOk = target.size <= 0 || received == target.size
            if (!sizeOk || (target.sha256.isNotEmpty() && hex(hash.digest()) != target.sha256)) throw IOException("APK check failed")
            if (!part.renameTo(file)) throw IOException("Cannot save APK")
            return file
        } finally {
            part.delete()
        }
    }

    /** True only when both signatures can be read and they do not match; otherwise the system installer decides. */
    private fun signedDifferently(file: File): Boolean {
        val archive = context.packageManager.getPackageArchiveInfo(file.absolutePath, signatureFlag()) ?: return false
        if (archive.packageName != context.packageName) throw IOException("Unexpected package")
        val installed = signers(context.packageManager.getPackageInfo(context.packageName, signatureFlag()))
        val offered = signers(archive)
        return installed.isNotEmpty() && offered.isNotEmpty() && installed != offered
    }

    @Suppress("DEPRECATION")
    private fun signatureFlag() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo): Set<String> {
        val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo?.apkContentsSigners else info.signatures
        return list.orEmpty().map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }.toSet()
    }

    private fun sha256(file: File): String {
        val hash = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                hash.update(buffer, 0, count)
            }
        }
        return hex(hash.digest())
    }

    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

    private fun open(url: String): HttpURLConnection {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.setRequestProperty("User-Agent", "DragonClaw-Android-Updater")
        if (connection.responseCode !in 200..299) {
            connection.disconnect()
            throw IOException("HTTP ${connection.responseCode}")
        }
        return connection
    }

    private inline fun <T> HttpURLConnection.use(block: (HttpURLConnection) -> T): T = try { block(this) } finally { disconnect() }

    private companion object {
        const val KEY_CHECKED_AT = "app_update_checked_at"
        const val KEY_SKIPPED = "app_update_skipped"
        const val KEY_AWAITING_PERMISSION = "app_update_awaiting_permission"
        const val CHECK_INTERVAL_MS = 24L * 60 * 60 * 1000
    }
}
