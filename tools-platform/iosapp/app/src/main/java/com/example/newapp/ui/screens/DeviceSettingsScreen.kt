package com.example.newapp.ui.screens

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.newapp.shared.model.*
import com.example.newapp.state.DragonClawViewModel
import com.example.newapp.ui.components.*
import com.example.newapp.ui.theme.LocalDragonClawPalette
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.ceil

/** A device joins its own hotspot page at this address; the pairing code travels in the fragment. */
private const val PASSPORT_SETUP_PAGE = "http://192.168.4.1/#pair="
private const val SPEAKER_NAME_MAX = 12

private fun deviceTime(ms: Long?): String =
    if (ms == null || ms <= 0L) "" else SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date(ms))

/**
 * Plays one thing at a time, straight from the server. A recording can be an hour long,
 * so a stretch of it is fetched with range requests instead of downloading the whole file.
 */
@Stable
internal class SettingsAudioPlayer(private val context: Context, private val scope: CoroutineScope) {
    var key by mutableStateOf("")
        private set
    var loading by mutableStateOf(false)
        private set
    private var player: MediaPlayer? = null
    private var watch: Job? = null

    fun stop() {
        watch?.cancel()
        watch = null
        player?.release()
        player = null
        key = ""
        loading = false
    }

    fun toggle(id: String, url: String, token: String, from: Double = 0.0, until: Double = Double.MAX_VALUE, onError: () -> Unit) {
        val again = key == id
        stop()
        if (again) return
        key = id
        loading = true
        val next = MediaPlayer()
        player = next
        fun begin() {
            if (player !== next) return
            loading = false
            next.start()
            if (until == Double.MAX_VALUE) return
            watch = scope.launch {
                while (player === next && next.currentPosition < until * 1000) delay(150L)
                if (player === next) stop()
            }
        }
        val failed = { if (player === next) { stop(); onError() } }
        runCatching {
            next.setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            )
            next.setDataSource(context, Uri.parse(url), mapOf("Authorization" to "Bearer $token"))
            next.setOnErrorListener { _, _, _ -> failed(); true }
            next.setOnCompletionListener { if (player === next) stop() }
            next.setOnSeekCompleteListener { begin() }
            next.setOnPreparedListener { if (from > 0.0) next.seekTo((from * 1000).toInt()) else begin() }
            next.prepareAsync()
        }.onFailure { failed() }
    }
}

private class SpeakerEdit(val recording: DeviceRecordingItem, val speaker: RecordingSpeakerItem)

@Composable
fun DevicesAndVoicesModalSheet(vm: DragonClawViewModel, onOpenConversation: (id: String, title: String) -> Unit, onDismiss: () -> Unit) {
    val lang = vm.language
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val audio = remember { SettingsAudioPlayer(context.applicationContext, scope) }

    var tab by remember { mutableIntStateOf(0) }
    var devices by remember { mutableStateOf<List<DeviceKeyItem>?>(null) }
    var voices by remember { mutableStateOf<VoicePeopleOverviewResponse?>(null) }
    var recordings by remember { mutableStateOf<List<DeviceRecordingItem>?>(null) }
    var deviceTones by remember { mutableStateOf<DeviceVoicesListResponse?>(null) }
    var toneLink by remember { mutableStateOf("") }
    var foundTone by remember { mutableStateOf<DeviceFavoriteVoiceItem?>(null) }
    var searchingTone by remember { mutableStateOf(false) }
    var savingTone by remember { mutableStateOf(false) }
    var showDefaultVoiceMenu by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    var removeDevice by remember { mutableStateOf<DeviceKeyItem?>(null) }
    var renamePerson by remember { mutableStateOf<VoicePersonItem?>(null) }
    var removePerson by remember { mutableStateOf<VoicePersonItem?>(null) }
    var allowPerson by remember { mutableStateOf<VoicePersonItem?>(null) }
    var speakerEdit by remember { mutableStateOf<SpeakerEdit?>(null) }

    fun ok(message: String) { notice = message; error = null }
    fun fail(message: String) { error = message; notice = null }
    fun loadDevices() {
        vm.sdk.fetchDeviceKeys(vm.token, onSuccess = { devices = it.devices.filterNot { item -> item.revoked } }, onError = ::fail)
    }
    fun loadRecordings() {
        vm.sdk.fetchDeviceRecordings(vm.token, onSuccess = { recordings = it.recordings }, onError = ::fail)
    }
    fun loadVoices() {
        vm.sdk.fetchVoicePeople(vm.token, onSuccess = { voices = it }, onError = ::fail)
    }
    fun loadDeviceTones() {
        vm.sdk.fetchDeviceVoices(vm.token, onSuccess = { deviceTones = it }, onError = {})
    }
    fun loadAll() { error = null; vm.loadReadAloudVoices(); loadDevices(); loadVoices(); loadRecordings(); loadDeviceTones() }
    fun play(id: String, url: String, from: Double = 0.0, until: Double = Double.MAX_VALUE) =
        audio.toggle(id, url, vm.token, from, until) { fail(settingsText(lang, "这段声音放不出来", "This audio cannot be played")) }
    /** A clip is at most 15 seconds: enough to tell who is speaking. */
    fun playSpeaker(id: String, recording: DeviceRecordingItem, speaker: RecordingSpeakerItem) =
        play(id, vm.sdk.buildDeviceRecordingUrl(recording.id), speaker.at, minOf(speaker.end, speaker.at + 15))

    LaunchedEffect(Unit) { loadAll() }
    DisposableEffect(Unit) { onDispose { audio.stop() } }

    SettingsSheet(settingsText(lang, "硬件设备与声纹", "Hardware & Voices"), lang, onDismiss, onRefresh = ::loadAll, header = {
        SettingsTabs(
            listOf(
                settingsText(lang, "设备", "Devices"),
                settingsText(lang, "录音", "Recordings"),
                settingsText(lang, "声纹", "Voices"),
                settingsText(lang, "音色", "Tones")
            ),
            tab
        ) { tab = it; notice = null; error = null }
        SettingsNotice(error, isError = true)
        SettingsNotice(notice)
    }) {
        when (tab) {
            0 -> {
                PairingCard(vm, onPaired = { name -> ok(settingsText(lang, "“$name”配对成功", "\"$name\" is paired")); loadDevices() }, onError = ::fail)
                val list = devices
                if (list == null) { if (error == null) SettingsLoading() }
                else if (list.isEmpty()) SettingsHint(settingsText(lang, "还没有设备。", "No devices yet."))
                else {
                    list.forEach { device ->
                        DeviceCard(
                            device = device,
                            lang = lang,
                            onTest = {
                                vm.sdk.sendDeviceTestAlert(vm.token, device.id, onSuccess = { ok(settingsText(lang, "已发给“${device.name}”，看看它有没有提醒", "Sent to \"${device.name}\"; check that it shows up")) }, onError = ::fail)
                            },
                            onToggle = {
                                val next = !device.disabled
                                vm.sdk.setDeviceDisabled(vm.token, device.id, next, onSuccess = {
                                    ok(if (next) settingsText(lang, "“${device.name}”已停用，连不上你的账号了", "\"${device.name}\" is off and can no longer reach your account") else settingsText(lang, "“${device.name}”已恢复", "\"${device.name}\" is back on"))
                                    loadDevices()
                                }, onError = ::fail)
                            },
                            onRemove = { removeDevice = device }
                        )
                    }
                    SettingsHint(settingsText(lang, "设备丢了就先停用：它会马上连不上你的账号，找回来再恢复，不用重新配对。", "Lost a device? Turn it off: it loses access at once. Turn it back on when you find it; no pairing needed."))
                }
            }
            1 -> {
                val list = recordings
                if (list == null) { if (error == null) SettingsLoading() }
                else if (list.isEmpty()) SettingsHint(settingsText(lang, "还没有录音。在设备上录一段长备忘，结束后这里会有总结。", "No recordings yet. Record a long memo on a device; its summary appears here."))
                else {
                    SettingsHint(settingsText(lang, "听一段，认出是谁就起名字，文字稿和总结会一起改。", "Listen, then name the person: the transcript and the summary are updated."))
                    list.forEach { recording ->
                        RecordingCard(
                            recording = recording,
                            lang = lang,
                            playingKey = audio.key,
                            loading = audio.loading,
                            onPlay = { play("rec:${recording.id}", vm.sdk.buildDeviceRecordingUrl(recording.id)) },
                            onPlaySpeaker = { playSpeaker("rec:${recording.id}:${it.name}", recording, it) },
                            onName = { audio.stop(); speakerEdit = SpeakerEdit(recording, it) },
                            onOpen = { audio.stop(); onOpenConversation(recording.sessionId, recording.title) }
                        )
                    }
                }
            }
            2 -> {
                val data = voices
                if (data == null) { if (error == null) SettingsLoading(); return@SettingsSheet }
                if (!data.available) SettingsNotice(settingsText(lang, "电脑上还没装声纹组件，暂时认不出人。", "The voiceprint component is not installed on the computer, so nobody can be recognized yet."), isError = true)
                if (data.people.isEmpty()) SettingsHint(settingsText(lang, "名单还是空的。可以在眼镜的手机页面里录，也可以给录音里的人起名字。", "The list is empty. Record a voice in the glasses app, or name someone in a recording."))
                else SettingsHint(settingsText(lang, "录音里会认出名单上的人。声音只存在你的电脑上，不想留的可以删除。", "People on this list are recognized in recordings. Voices stay on your computer; delete any you do not want."))
                data.people.sortedByDescending { it.named }.forEach { person ->
                    val print = person.prints.firstOrNull { it.sample }
                    val heard = if (print != null) null else recordings.orEmpty().firstNotNullOfOrNull { row -> row.speakers.firstOrNull { it.name == person.name }?.let { row to it } }
                    val key = "voice:${person.id}"
                    VoiceCard(
                        person = person,
                        lang = lang,
                        playing = audio.key == key,
                        loading = audio.key == key && audio.loading,
                        onPlay = when {
                            print != null -> ({ play(key, vm.sdk.buildVoiceSampleUrl(person.id, print.source)) })
                            heard != null -> ({ playSpeaker(key, heard.first, heard.second) })
                            else -> null
                        },
                        onRename = { audio.stop(); renamePerson = person },
                        onRemove = { audio.stop(); removePerson = person },
                        onCanAsk = { next ->
                            if (next) allowPerson = person
                            else vm.sdk.updateVoicePerson(vm.token, person.id, name = null, canAsk = false, onSuccess = { voices = it; ok(settingsText(lang, "“${person.name}”不能提问了", "\"${person.name}\" can no longer ask")) }, onError = ::fail)
                        }
                    )
                }
            }
            else -> {
                val palette = LocalDragonClawPalette.current
                SettingsCard {
                    Text(settingsText(lang, "手机与网页默认朗读音色", "Default Voice (Mobile & Web)"), fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.inkPrimary)
                    SettingsHint(settingsText(lang, "保存在服务器，优先使用 Fish Audio 自然语音，手机与网页自动同步。", "Stored on server and synced across Mobile & Web using Fish Audio."))
                    if (vm.readAloudVoices.isNotEmpty()) {
                        Box {
                            OutlinedButton(
                                onClick = { showDefaultVoiceMenu = true },
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(vm.selectedVoiceDisplayName, color = palette.accentStrong, modifier = Modifier.weight(1f))
                                Icon(Icons.Rounded.UnfoldMore, contentDescription = null, tint = palette.inkMuted, modifier = Modifier.size(16.dp))
                            }
                            DropdownMenu(expanded = showDefaultVoiceMenu, onDismissRequest = { showDefaultVoiceMenu = false }) {
                                vm.readAloudVoices.forEach { v ->
                                    DropdownMenuItem(
                                        text = {
                                            Text(
                                                v.localizedLabel(lang),
                                                fontWeight = if (v.id == vm.selectedVoicePersona) FontWeight.Bold else FontWeight.Normal,
                                                color = if (v.id == vm.selectedVoicePersona) palette.accentStrong else palette.inkPrimary
                                            )
                                        },
                                        onClick = {
                                            vm.updateVoicePersona(v.id)
                                            showDefaultVoiceMenu = false
                                            ok(settingsText(lang, "已保存默认朗读音色并同步到服务器", "Default reading voice synced to server"))
                                        }
                                    )
                                }
                            }
                        }
                    } else {
                        SettingsHint(settingsText(lang, "尚未加载到 Fish Audio 音色列表，请点右上角刷新或检查保险箱中的 FISH_AUDIO_API_KEY。", "No Fish Audio voices loaded. Tap refresh or check FISH_AUDIO_API_KEY in Vault."))
                    }
                }

                val tones = deviceTones
                if (tones == null) {
                    if (error == null) SettingsLoading()
                } else {
                    val remaining = (tones.max - tones.voices.size - tones.own.size).coerceAtLeast(0)
                    SettingsCard {
                        Text(settingsText(lang, "自建与收藏音色（Fish Audio）", "My & Saved Voices (Fish Audio)"), fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.inkPrimary)
                        SettingsHint(settingsText(lang, "粘贴 Fish Audio 公开音色链接后，手机、网页、AI Passport 和眼镜均可使用。还可添加 $remaining 个。", "Paste a public Fish Audio voice link to use it across Mobile, Web, AI Passport & glasses. $remaining slots left."))

                        tones.own.forEach { item ->
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(item.name, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, color = palette.inkPrimary)
                                    Text(settingsText(lang, "自建音色（在 Fish Audio 管理）", "Your own voice (managed on Fish Audio)"), fontSize = 11.sp, color = palette.inkMuted)
                                }
                                TextButton(onClick = {
                                    vm.updateVoicePersona(item.id)
                                    ok(settingsText(lang, "已设为默认朗读音色：${item.name}", "Set default voice: ${item.name}"))
                                }) {
                                    Text(if (vm.selectedVoicePersona == item.id) settingsText(lang, "当前默认", "Default") else settingsText(lang, "设为默认", "Use"), fontSize = 12.sp, color = palette.accentStrong)
                                }
                            }
                        }

                        tones.voices.forEach { item ->
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                                Text(item.title.ifBlank { item.name }, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, color = palette.inkPrimary)
                                Text(
                                    if (item.author.isNotBlank()) settingsText(lang, "作者：${item.author}", "By ${item.author}") else settingsText(lang, "Fish Audio 收藏音色", "Saved Fish Audio voice"),
                                    fontSize = 11.sp,
                                    color = palette.inkMuted
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    if (item.sample.isNotBlank()) {
                                        val key = "tone:${item.id}"
                                        AssistChip(
                                            onClick = { audio.toggle(key, item.sample, "", 0.0, Double.MAX_VALUE) { fail(settingsText(lang, "样音暂时无法播放", "Sample unavailable")) } },
                                            label = { Text(if (audio.key == key) settingsText(lang, "停止", "Stop") else settingsText(lang, "试听", "Listen"), fontSize = 11.5.sp) }
                                        )
                                    }
                                    AssistChip(
                                        onClick = {
                                            vm.updateVoicePersona(item.id)
                                            ok(settingsText(lang, "已设为默认朗读音色：${item.name}", "Set default voice: ${item.name}"))
                                        },
                                        label = { Text(if (vm.selectedVoicePersona == item.id) settingsText(lang, "当前默认", "Default") else settingsText(lang, "设为默认", "Set Default"), fontSize = 11.5.sp) }
                                    )
                                    Spacer(Modifier.weight(1f))
                                    IconButton(onClick = {
                                        vm.sdk.removeDeviceFavoriteVoice(vm.token, item.id, onSuccess = {
                                            ok(settingsText(lang, "已删除收藏音色", "Removed saved voice"))
                                            loadDeviceTones()
                                            vm.loadReadAloudVoices()
                                        }, onError = ::fail)
                                    }, modifier = Modifier.size(30.dp)) {
                                        Icon(Icons.Rounded.DeleteOutline, contentDescription = "Delete", tint = palette.danger, modifier = Modifier.size(17.dp))
                                    }
                                }
                            }
                        }

                        val found = foundTone
                        if (found != null) {
                            Surface(shape = RoundedCornerShape(12.dp), color = palette.chipSurface, modifier = Modifier.fillMaxWidth()) {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(10.dp)) {
                                    Text(found.title.ifBlank { found.name }, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, color = palette.inkPrimary)
                                    if (found.author.isNotBlank()) {
                                        Text(settingsText(lang, "作者：${found.author}", "By ${found.author}"), fontSize = 11.sp, color = palette.inkMuted)
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        if (found.sample.isNotBlank()) {
                                            val key = "tone:found:${found.id}"
                                            AssistChip(
                                                onClick = { audio.toggle(key, found.sample, "", 0.0, Double.MAX_VALUE) { fail(settingsText(lang, "样音暂时无法播放", "Sample unavailable")) } },
                                                label = { Text(if (audio.key == key) settingsText(lang, "停止", "Stop") else settingsText(lang, "试听", "Listen"), fontSize = 11.5.sp) }
                                            )
                                        }
                                        Button(
                                            enabled = !savingTone,
                                            onClick = {
                                                savingTone = true
                                                vm.sdk.addDeviceFavoriteVoice(vm.token, found.id, onSuccess = {
                                                    savingTone = false
                                                    foundTone = null
                                                    toneLink = ""
                                                    loadDeviceTones()
                                                    vm.loadReadAloudVoices()
                                                    ok(settingsText(lang, "已收藏音色「${found.name}」，手机、网页和硬件设备均可选用", "Saved \"${found.name}\" across Mobile, Web & devices"))
                                                }, onError = { savingTone = false; fail(it) })
                                            },
                                            shape = RoundedCornerShape(10.dp),
                                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong)
                                        ) {
                                            Text(if (savingTone) settingsText(lang, "添加中…", "Adding…") else settingsText(lang, "加入收藏", "Add"), fontSize = 12.sp, color = Color.White)
                                        }
                                        TextButton(onClick = { foundTone = null }) {
                                            Text(settingsText(lang, "取消", "Cancel"), fontSize = 12.sp, color = palette.inkMuted)
                                        }
                                    }
                                }
                            }
                        } else if (remaining > 0) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                OutlinedTextField(
                                    value = toneLink,
                                    onValueChange = { toneLink = it },
                                    singleLine = true,
                                    placeholder = { Text(settingsText(lang, "粘贴 Fish Audio 音色链接或 ID", "Paste Fish Audio link or ID"), fontSize = 12.sp) },
                                    modifier = Modifier.weight(1f)
                                )
                                Button(
                                    enabled = !searchingTone && toneLink.isNotBlank(),
                                    onClick = {
                                        searchingTone = true
                                        error = null
                                        vm.sdk.findDeviceFavoriteVoice(vm.token, toneLink.trim(), onSuccess = {
                                            searchingTone = false
                                            foundTone = it
                                        }, onError = { searchingTone = false; fail(it) })
                                    },
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentStrong)
                                ) {
                                    Text(if (searchingTone) "..." else settingsText(lang, "查找", "Find"), fontSize = 12.sp, color = Color.White)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    removeDevice?.let { device ->
        SettingsConfirm(
            title = settingsText(lang, "删除“${device.name}”？", "Delete \"${device.name}\"?"),
            text = settingsText(lang, "它会马上连不上你的账号，以后要用得重新配对。只是暂时找不到的话，用“停用”就行。", "It loses access at once and must be paired again to come back. If it is only misplaced, turn it off instead."),
            confirm = settingsText(lang, "删除", "Delete"),
            lang = lang,
            onDismiss = { removeDevice = null },
            onConfirm = { vm.sdk.revokeDeviceKey(vm.token, device.id, onSuccess = { ok(settingsText(lang, "已删除", "Deleted")); loadDevices() }, onError = ::fail) }
        )
    }
    allowPerson?.let { person ->
        SettingsConfirm(
            title = settingsText(lang, "允许“${person.name}”提问？", "Let \"${person.name}\" ask questions?"),
            text = settingsText(lang, "打开后，这个人对眼镜说话就能让 Dragon Claw 操作你的电脑。声纹可能认错。", "This person will be able to control your computer through the glasses. Voices can be mistaken."),
            confirm = settingsText(lang, "允许", "Allow"),
            lang = lang,
            onDismiss = { allowPerson = null },
            onConfirm = { vm.sdk.updateVoicePerson(vm.token, person.id, name = null, canAsk = true, onSuccess = { voices = it; ok(settingsText(lang, "“${person.name}”可以提问了", "\"${person.name}\" can now ask")) }, onError = ::fail) }
        )
    }
    removePerson?.let { person ->
        SettingsConfirm(
            title = settingsText(lang, "删除“${person.name}”？", "Delete \"${person.name}\"?"),
            text = settingsText(lang, "声纹会一起删掉，不能恢复。", "The voiceprint is deleted too and cannot be restored."),
            confirm = settingsText(lang, "删除", "Delete"),
            lang = lang,
            onDismiss = { removePerson = null },
            onConfirm = { vm.sdk.deleteVoicePerson(vm.token, person.id, onSuccess = { voices = it; ok(settingsText(lang, "已删除", "Deleted")) }, onError = ::fail) }
        )
    }
    renamePerson?.let { person ->
        VoiceNameDialog(
            title = if (person.named) settingsText(lang, "给“${person.name}”改名", "Rename \"${person.name}\"") else settingsText(lang, "“${person.name}”是谁？", "Who is \"${person.name}\"?"),
            initial = if (person.named) person.name else "",
            known = voices?.people.orEmpty().filter { it.named && it.name != person.name }.map { it.name },
            lang = lang,
            onDismiss = { renamePerson = null },
            onSave = { name, done, failed ->
                vm.sdk.updateVoicePerson(vm.token, person.id, name = name, canAsk = null, onSuccess = { voices = it; done(); ok(settingsText(lang, "已改成“$name”", "Renamed to \"$name\"")); loadRecordings() }, onError = failed)
            }
        )
    }
    speakerEdit?.let { edit ->
        val key = "edit:${edit.recording.id}:${edit.speaker.name}"
        var check by remember(edit) { mutableStateOf<SpeakerCheckResponse?>(null) }
        var learn by remember(edit) { mutableStateOf(false) }
        var canAsk by remember(edit) { mutableStateOf(false) }
        val available = voices?.available == true
        LaunchedEffect(edit) {
            if (!available) return@LaunchedEffect
            vm.sdk.checkRecordingSpeaker(vm.token, edit.recording.id, edit.speaker.name, onSuccess = { check = it; learn = it.can }, onError = { check = SpeakerCheckResponse(can = false, message = it) })
        }
        VoiceNameDialog(
            title = if (edit.speaker.unknown) settingsText(lang, "“${edit.speaker.name}”是谁？", "Who is \"${edit.speaker.name}\"?") else settingsText(lang, "把“${edit.speaker.name}”改成谁？", "Who should \"${edit.speaker.name}\" be?"),
            initial = "",
            known = voices?.people.orEmpty().filter { it.named && it.name != edit.speaker.name }.map { it.name },
            lang = lang,
            onDismiss = { audio.stop(); speakerEdit = null },
            onSave = { name, done, failed ->
                vm.sdk.renameRecordingSpeaker(vm.token, edit.recording.id, from = edit.speaker.name, to = name, index = null, learn = learn, canAsk = learn && canAsk, onSuccess = {
                    done()
                    ok(it.message?.takeIf(String::isNotBlank) ?: settingsText(lang, "已改成“$name”", "Renamed to \"$name\""))
                    loadVoices()
                    loadRecordings()
                }, onError = failed)
            }
        ) {
            SettingsAction(
                if (audio.key == key && !audio.loading) settingsText(lang, "停止", "Stop") else settingsText(lang, "听一段", "Listen"),
                { playSpeaker(key, edit.recording, edit.speaker) },
                icon = if (audio.key == key) Icons.Rounded.Stop else Icons.Rounded.PlayArrow,
                busy = audio.key == key && audio.loading
            )
            if (available) {
                val result = check
                if (result != null && !result.can) SettingsHint(settingsText(lang, "不能记住这个声音：${result.message}", "This voice cannot be remembered: ${result.message}"))
                else SettingsToggle(
                    title = settingsText(lang, "记住或强化这个声音，以后认得更准", "Remember or refine this voice for better accuracy"),
                    hint = if (result == null) settingsText(lang, "正在检查够不够清楚…", "Checking whether it is clear enough…") else null,
                    checked = learn,
                    enabled = result != null,
                    onChange = { learn = it }
                )
                if (learn) SettingsToggle(
                    title = settingsText(lang, "允许这个人提问", "Let this person ask questions"),
                    hint = settingsText(lang, "能用说话操作你的电脑，声纹也可能认错", "They can control your computer by voice, and voices can be mistaken"),
                    checked = canAsk,
                    onChange = { canAsk = it }
                )
            }
        }
    }
}

@Composable
private fun PairingCard(vm: DragonClawViewModel, onPaired: (String) -> Unit, onError: (String) -> Unit) {
    val palette = LocalDragonClawPalette.current
    val lang = vm.language
    val context = LocalContext.current
    var name by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("passport") }
    var pairing by remember { mutableStateOf<DevicePairingStartResponse?>(null) }
    var starting by remember { mutableStateOf("") }
    var copied by remember { mutableStateOf(false) }
    var minutes by remember { mutableIntStateOf(10) }

    fun start(next: String) {
        starting = next
        kind = next
        val fallback = if (next == "glasses") settingsText(lang, "智能眼镜", "Smart glasses") else "AI Passport"
        vm.sdk.startDevicePairing(vm.token, name.trim().ifBlank { fallback }, next, onSuccess = { pairing = it; copied = false; starting = "" }, onError = { starting = ""; onError(it) })
    }
    // The server decides when a code is used or expired. Joining the device's hotspot
    // cuts this phone off for a while, so a failed check is simply tried again.
    LaunchedEffect(pairing) {
        val current = pairing ?: return@LaunchedEffect
        while (true) {
            minutes = ceil((current.expiresAt - System.currentTimeMillis()) / 60_000.0).toInt().coerceIn(1, 10)
            delay(2500L)
            vm.sdk.fetchDevicePairingStatus(vm.token, onSuccess = { status ->
                if (pairing === current) when (status.state) {
                    "done" -> { pairing = null; name = ""; onPaired(status.device?.name?.takeIf(String::isNotBlank) ?: settingsText(lang, "新设备", "New device")) }
                    "expired", "none" -> { pairing = null; onError(settingsText(lang, "配对码过期了，重新生成一个。", "The pairing code expired. Create a new one.")) }
                }
            }, onError = {})
        }
    }

    SettingsCard {
        val current = pairing
        if (current == null) {
            Text(settingsText(lang, "添加设备", "Add a device"), fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = palette.inkPrimary)
            SettingsField(settingsText(lang, "名字（可以不填）", "Name (optional)"), name, { name = it.take(40) }, placeholder = settingsText(lang, "例如：卧室", "e.g. Bedroom"))
            SettingsFlow {
                SettingsAction("AI Passport", { start("passport") }, icon = Icons.Rounded.Add, enabled = starting.isEmpty(), busy = starting == "passport", primary = true)
                SettingsAction(settingsText(lang, "智能眼镜", "Smart glasses"), { start("glasses") }, icon = Icons.Rounded.Add, enabled = starting.isEmpty(), busy = starting == "glasses", primary = true)
            }
            return@SettingsCard
        }
        val glasses = kind == "glasses"
        Row(verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(15.dp), strokeWidth = 2.dp, color = palette.accentStrong)
            Spacer(Modifier.width(8.dp))
            Text(if (glasses) settingsText(lang, "等待眼镜连接…", "Waiting for the glasses…") else settingsText(lang, "等待设备连接…", "Waiting for the device…"), fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = palette.inkPrimary)
        }
        val steps = if (glasses) listOf(
            settingsText(lang, "点“复制配对码”。", "Tap Copy code."),
            settingsText(lang, "在雷鸟 App 里打开眼镜应用“Dragon Claw”，进入“配置”。", "In the RayNeo app, open the Dragon Claw glasses app and go to 配置 (Settings)."),
            settingsText(lang, "粘贴到“配对码或设备钥匙”里，点“保存并连接”。", "Paste it into 配对码或设备钥匙 and tap 保存并连接 (Save and connect).")
        ) else listOf(
            settingsText(lang, "新设备开机会显示二维码，用相机扫它，连上设备的热点。用过的设备：长按上键 → 设置 → 配网和配对。", "A new device shows a QR code: scan it with the camera to join its hotspot. On a device already in use: hold Up → Settings → Wi-Fi and pairing."),
            settingsText(lang, "回到这里点“打开配网页”，配对码已经填好。", "Come back here and tap Open setup page; the code is already filled in."),
            settingsText(lang, "选 Wi-Fi、填密码，保存。", "Choose the Wi-Fi, enter its password and save.")
        )
        steps.forEachIndexed { index, step ->
            Row {
                Text("${index + 1}.", fontSize = 12.5.sp, lineHeight = 18.sp, color = palette.accentStrong, fontWeight = FontWeight.Bold, modifier = Modifier.width(18.dp))
                Text(step, fontSize = 12.5.sp, lineHeight = 18.sp, color = palette.inkSecondary)
            }
        }
        SettingsFlow {
            val copy = @Composable {
                SettingsAction(if (copied) settingsText(lang, "已复制", "Copied") else settingsText(lang, "复制配对码", "Copy code"), { copySensitive(context, current.code); copied = true }, icon = if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy, primary = glasses)
            }
            if (!glasses) {
                SettingsAction(settingsText(lang, "打开配网页", "Open setup page"), {
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PASSPORT_SETUP_PAGE + current.code)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }, icon = Icons.AutoMirrored.Rounded.OpenInNew, primary = true)
            }
            copy()
            SettingsAction(settingsText(lang, "取消", "Cancel"), {
                pairing = null
                vm.sdk.cancelDevicePairing(vm.token, onSuccess = {}, onError = onError)
            }, danger = true)
        }
        HorizontalDivider(color = palette.hairLine)
        SettingsHint(
            if (glasses) settingsText(lang, "雷鸟 App 在别的手机上？在那边点“扫码添加”，扫这个码：", "Is the RayNeo app on another phone? Tap 扫码添加 (Scan to add) there and scan this:")
            else settingsText(lang, "想用别的手机配网，让它连上热点后扫这个码：", "To use another phone, join the hotspot with it and scan this:")
        )
        QrCodeImage(
            text = if (glasses) current.code else PASSPORT_SETUP_PAGE + current.code,
            description = settingsText(lang, "配对二维码", "Pairing QR code"),
            modifier = Modifier.size(208.dp).align(Alignment.CenterHorizontally)
        )
        SelectionContainer {
            Text(current.code, fontSize = 10.5.sp, lineHeight = 15.sp, fontFamily = FontFamily.Monospace, color = palette.inkMuted)
        }
        SettingsHint(settingsText(lang, "还有 $minutes 分钟有效，只能用一次。别发给别人：谁先用，谁就能连上你的账号。", "Valid for $minutes more min, one use only. Do not share it: whoever uses it first gets access to your account."))
    }
}

@Composable
private fun DeviceCard(device: DeviceKeyItem, lang: String, onTest: () -> Unit, onToggle: () -> Unit, onRemove: () -> Unit) {
    val palette = LocalDragonClawPalette.current
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(if (device.isGlasses) Icons.Rounded.Visibility else Icons.Rounded.Badge, contentDescription = null, tint = if (device.disabled) palette.inkMuted else palette.accentStrong, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(device.name.ifBlank { if (device.isGlasses) settingsText(lang, "智能眼镜", "Smart glasses") else "AI Passport" }, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    if (device.disabled) SettingsPill(settingsText(lang, "已停用", "Off"), palette.danger)
                }
                val used = deviceTime(device.lastUsedAt)
                Text(
                    listOf(
                        if (device.isGlasses) settingsText(lang, "智能眼镜", "Smart glasses") else "AI Passport",
                        if (used.isEmpty()) settingsText(lang, "还没用过", "Never used") else settingsText(lang, "上次使用 $used", "Last used $used")
                    ).joinToString(" · "),
                    fontSize = 11.5.sp,
                    color = palette.inkMuted
                )
            }
        }
        SettingsFlow {
            SettingsAction(settingsText(lang, "发测试提醒", "Send test alert"), onTest, icon = Icons.Rounded.NotificationsActive, enabled = !device.disabled)
            SettingsAction(if (device.disabled) settingsText(lang, "恢复使用", "Turn on") else settingsText(lang, "停用", "Turn off"), onToggle, primary = device.disabled)
            SettingsAction(settingsText(lang, "删除", "Delete"), onRemove, danger = true)
        }
    }
}

@Composable
private fun RecordingCard(
    recording: DeviceRecordingItem,
    lang: String,
    playingKey: String,
    loading: Boolean,
    onPlay: () -> Unit,
    onPlaySpeaker: (RecordingSpeakerItem) -> Unit,
    onName: (RecordingSpeakerItem) -> Unit,
    onOpen: () -> Unit
) {
    val palette = LocalDragonClawPalette.current
    var open by remember(recording.id) { mutableStateOf(false) }
    val key = "rec:${recording.id}"
    SettingsCard {
        Text(recording.title.ifBlank { settingsText(lang, "录音", "Recording") }, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
        SettingsHint(if (recording.origin == "glasses") settingsText(lang, "用智能眼镜录的", "Recorded with smart glasses") else settingsText(lang, "用 AI Passport 录的", "Recorded with AI Passport"))
        if (recording.summary.isNotBlank()) {
            Text(recording.summary, fontSize = 13.sp, lineHeight = 19.sp, color = palette.inkSecondary, maxLines = if (open) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
        } else {
            SettingsHint(settingsText(lang, "这段录音没有总结。", "This recording has no summary."))
        }
        if (open) {
            RecordingList(settingsText(lang, "要点", "Key points"), recording.points)
            RecordingList(settingsText(lang, "待办", "To do"), recording.todos)
        }
        SettingsFlow {
            SettingsAction(if (playingKey == key && !loading) settingsText(lang, "停止", "Stop") else settingsText(lang, "播放", "Play"), onPlay, icon = if (playingKey == key) Icons.Rounded.Stop else Icons.Rounded.PlayArrow, busy = playingKey == key && loading)
            if (recording.points.isNotEmpty() || recording.todos.isNotEmpty() || recording.summary.length > 60) {
                SettingsAction(if (open) settingsText(lang, "收起", "Less") else settingsText(lang, "看完整总结", "Full summary"), { open = !open })
            }
            if (recording.sessionId.isNotBlank()) SettingsAction(settingsText(lang, "打开对话", "Open chat"), onOpen)
        }
        recording.speakers.forEach { speaker ->
            val clip = "$key:${speaker.name}"
            HorizontalDivider(color = palette.hairLine)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(speaker.name, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(settingsText(lang, "${speaker.count} 段", "${speaker.count} lines"), fontSize = 11.sp, color = palette.inkMuted)
                }
                SettingsAction(if (playingKey == clip && !loading) settingsText(lang, "停止", "Stop") else settingsText(lang, "听一段", "Listen"), { onPlaySpeaker(speaker) }, icon = if (playingKey == clip) Icons.Rounded.Stop else Icons.Rounded.PlayArrow, busy = playingKey == clip && loading)
                SettingsAction(if (speaker.unknown) settingsText(lang, "起名字", "Name") else settingsText(lang, "改名", "Rename"), { onName(speaker) })
            }
        }
    }
}

@Composable
private fun RecordingList(title: String, items: List<String>) {
    if (items.isEmpty()) return
    val palette = LocalDragonClawPalette.current
    Text(title, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = palette.inkMuted)
    items.forEach { item ->
        Row {
            Text("•", fontSize = 13.sp, lineHeight = 19.sp, color = palette.accentStrong, modifier = Modifier.width(14.dp))
            Text(item, fontSize = 13.sp, lineHeight = 19.sp, color = palette.inkSecondary)
        }
    }
}

@Composable
private fun VoiceCard(
    person: VoicePersonItem,
    lang: String,
    playing: Boolean,
    loading: Boolean,
    onPlay: (() -> Unit)?,
    onRename: () -> Unit,
    onRemove: () -> Unit,
    onCanAsk: (Boolean) -> Unit
) {
    val palette = LocalDragonClawPalette.current
    val sources = person.prints.map { if (it.source == "glasses") settingsText(lang, "眼镜", "glasses") else "AI Passport" }.distinct().joinToString(settingsText(lang, "、", ", "))
    val totalSamples = person.prints.sumOf { maxOf(1, it.sampleCount) }
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(if (person.named) Icons.Rounded.RecordVoiceOver else Icons.Rounded.QuestionMark, contentDescription = null, tint = if (person.named) palette.accentStrong else palette.warning, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(person.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.inkPrimary)
                Text(
                    listOf(
                        if (sources.isEmpty()) settingsText(lang, "还没录声纹", "No voiceprint yet") else settingsText(lang, "声纹来自$sources", "Voiceprint from $sources"),
                        if (totalSamples > 1) settingsText(lang, "已融合 $totalSamples 组样本", "$totalSamples samples") else "",
                        if (person.named) "" else settingsText(lang, "起名后所有录音一起改", "naming updates every recording")
                    ).filter { it.isNotBlank() }.joinToString(" · "),
                    fontSize = 11.5.sp,
                    color = palette.inkMuted
                )
            }
        }
        SettingsFlow {
            if (onPlay != null) SettingsAction(if (playing && !loading) settingsText(lang, "停止", "Stop") else settingsText(lang, "听声音", "Listen"), onPlay, icon = if (playing) Icons.Rounded.Stop else Icons.Rounded.PlayArrow, busy = loading)
            SettingsAction(if (person.named) settingsText(lang, "改名", "Rename") else settingsText(lang, "起名字", "Name"), onRename)
            SettingsAction(settingsText(lang, "删除", "Delete"), onRemove, danger = true)
        }
        if (person.named) {
            HorizontalDivider(color = palette.hairLine)
            SettingsToggle(
                title = settingsText(lang, "允许提问", "May ask questions"),
                hint = if (person.canAsk) settingsText(lang, "对眼镜说话就能让 Dragon Claw 做事", "Can give Dragon Claw work through the glasses") else settingsText(lang, "只认名字，不能提问", "Recognized only, cannot ask"),
                checked = person.canAsk,
                onChange = onCanAsk
            )
        }
    }
}

/** Renaming also rewrites the transcript and the summary, so it can take a few seconds. */
@Composable
private fun VoiceNameDialog(
    title: String,
    initial: String,
    known: List<String>,
    lang: String,
    onDismiss: () -> Unit,
    onSave: (name: String, done: () -> Unit, failed: (String) -> Unit) -> Unit,
    extra: @Composable ColumnScope.() -> Unit = {}
) {
    val palette = LocalDragonClawPalette.current
    var name by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = palette.cardSurface,
        title = { Text(title, color = palette.inkPrimary, fontSize = 17.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.verticalScroll(rememberScrollState())) {
                SettingsField(settingsText(lang, "名字", "Name"), name, { name = it.take(SPEAKER_NAME_MAX) })
                if (known.isNotEmpty()) {
                    SettingsFlow(rowGap = 0.dp) {
                        known.forEach { item -> AssistChip(onClick = { name = item }, label = { Text(item, fontSize = 12.sp) }) }
                    }
                }
                extra()
                if (busy) SettingsHint(settingsText(lang, "正在改名并重写总结，要几秒钟…", "Renaming and rewriting the summary; this takes a few seconds…"))
                SettingsNotice(error, isError = true)
            }
        },
        confirmButton = {
            SettingsDialogButton(settingsText(lang, "保存", "Save"), enabled = name.isNotBlank() && name.trim() != initial && !busy) {
                busy = true
                error = null
                onSave(name.trim(), { busy = false; onDismiss() }, { busy = false; error = it })
            }
        },
        dismissButton = {
            SettingsDialogButton(settingsText(lang, "取消", "Cancel"), enabled = !busy, quiet = true, onClick = onDismiss)
        }
    )
}

/** 对话内点击录音逐段说话人后弹出的试听、改名与声纹学习弹窗（与 Web 端 `ToolsVoiceNames.rename` 一致）。 */
@Composable
internal fun ChatRecordingSpeakerDialog(
    vm: DragonClawViewModel,
    audio: SettingsAudioPlayer,
    recordingId: String,
    line: RecordingTranscriptLine,
    onDismiss: () -> Unit,
    onSaved: (String) -> Unit
) {
    val lang = vm.language
    val palette = LocalDragonClawPalette.current
    val clipKey = "chat-edit:$recordingId:${line.index}"
    val canChooseScope = line.speakerLineCount >= 2

    var voices by remember(recordingId, line.index) { mutableStateOf<VoicePeopleOverviewResponse?>(null) }
    var check by remember(recordingId, line.index) { mutableStateOf<SpeakerCheckResponse?>(null) }
    var scopeTab by remember(recordingId, line.index) { mutableIntStateOf(0) }
    var learn by remember(recordingId, line.index) { mutableStateOf(false) }
    var canAsk by remember(recordingId, line.index) { mutableStateOf(false) }
    var playError by remember(recordingId, line.index) { mutableStateOf<String?>(null) }

    val onlyThisLine = canChooseScope && scopeTab == 1
    val canLearn = (voices?.available == true) && !onlyThisLine

    LaunchedEffect(recordingId, line.index) {
        vm.sdk.fetchVoicePeople(
            vm.token,
            onSuccess = { loaded ->
                voices = loaded
                if (loaded.available) {
                    vm.sdk.checkRecordingSpeaker(
                        vm.token,
                        recordingId,
                        line.speaker,
                        onSuccess = { res ->
                            check = res
                            learn = res.can
                        },
                        onError = { err ->
                            check = SpeakerCheckResponse(can = false, message = err)
                        }
                    )
                }
            },
            onError = {}
        )
    }

    VoiceNameDialog(
        title = if (line.isUnknownSpeaker) {
            settingsText(lang, "“${line.speaker}”是谁？", "Who is \"${line.speaker}\"?")
        } else {
            settingsText(lang, "把“${line.speaker}”改成谁？", "Who should \"${line.speaker}\" be?")
        },
        initial = "",
        known = voices?.people.orEmpty().filter { it.named && it.name != line.speaker }.map { it.name },
        lang = lang,
        onDismiss = {
            audio.stop()
            onDismiss()
        },
        onSave = { name, done, failed ->
            val shouldLearn = canLearn && learn
            vm.sdk.renameRecordingSpeaker(
                token = vm.token,
                recordingId = recordingId,
                from = line.speaker,
                to = name,
                index = if (onlyThisLine) line.index else null,
                learn = shouldLearn,
                canAsk = shouldLearn && canAsk,
                onSuccess = { res ->
                    done()
                    val msg = res.message?.takeIf(String::isNotBlank)
                        ?: settingsText(lang, "已改成“$name”", "Renamed to \"$name\"")
                    onSaved(msg)
                },
                onError = failed
            )
        }
    ) {
        val until = minOf(line.endSeconds, line.startSeconds + 15.0)
        SettingsAction(
            if (audio.key == clipKey && !audio.loading) {
                settingsText(lang, "停止", "Stop")
            } else {
                settingsText(lang, "听这一段（${line.timeLabel}）", "Listen (${line.timeLabel})")
            },
            onClick = {
                playError = null
                audio.toggle(
                    clipKey,
                    vm.sdk.buildDeviceRecordingUrl(recordingId),
                    vm.token,
                    from = line.startSeconds,
                    until = until
                ) {
                    playError = settingsText(lang, "这段声音放不出来", "This audio cannot be played")
                }
            },
            icon = if (audio.key == clipKey) Icons.Rounded.Stop else Icons.Rounded.PlayArrow,
            busy = audio.key == clipKey && audio.loading
        )
        SettingsNotice(playError, isError = true)
        if (line.text.isNotBlank()) {
            Text(
                text = line.text,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = palette.inkSecondary,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis
            )
        }
        if (canChooseScope) {
            SettingsTabs(
                listOf(
                    settingsText(lang, "全部 ${line.speakerLineCount} 段", "All ${line.speakerLineCount} lines"),
                    settingsText(lang, "只改这一段", "Only this line")
                ),
                scopeTab
            ) { scopeTab = it }
        }
        if (canLearn) {
            val result = check
            if (result != null && !result.can) {
                SettingsHint(settingsText(lang, "不能记住这个声音：${result.message}", "This voice cannot be remembered: ${result.message}"))
            } else {
                SettingsToggle(
                    title = settingsText(lang, "记住或强化这个声音，以后认得更准", "Remember or refine this voice for better accuracy"),
                    hint = if (result == null) settingsText(lang, "正在检查够不够清楚…", "Checking whether it is clear enough…") else null,
                    checked = learn,
                    enabled = result != null,
                    onChange = { learn = it }
                )
                if (learn) {
                    SettingsToggle(
                        title = settingsText(lang, "允许这个人提问", "Let this person ask questions"),
                        hint = settingsText(lang, "能用说话操作你的电脑，声纹也可能认错", "They can control your computer by voice, and voices can be mistaken"),
                        checked = canAsk,
                        onChange = { canAsk = it }
                    )
                }
            }
        }
    }
}
