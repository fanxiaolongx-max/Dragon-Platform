import AVFoundation
import SwiftUI
import shared

/// Plays one thing at a time, straight from the server. A recording can be an hour long,
/// so a stretch of it is streamed instead of downloading the whole file.
@MainActor
@Observable
final class SettingsAudioPlayer {
    private(set) var key = ""
    private(set) var loading = false
    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var statusWatch: NSKeyValueObservation?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    func stop() {
        statusWatch?.invalidate()
        statusWatch = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        player?.pause()
        player = nil
        key = ""
        loading = false
    }

    func toggle(_ id: String, address: String, token: String, from: Double = 0, until: Double? = nil, onError: @escaping () -> Void) {
        let again = key == id
        stop()
        guard !again else { return }
        guard let url = URL(string: address), let host = url.host else { return onError() }
        key = id
        loading = true
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true)

        // The media loader makes its own requests, so it gets the sign-in as a cookie.
        let cookie = HTTPCookie(properties: [.name: "tools_token", .value: token, .domain: host, .path: "/"])
        let asset = AVURLAsset(url: url, options: cookie.map { [AVURLAssetHTTPCookiesKey: [$0]] })
        let item = AVPlayerItem(asset: asset)
        if let until { item.forwardPlaybackEndTime = CMTime(seconds: until, preferredTimescale: 600) }
        let next = AVPlayer(playerItem: item)
        player = next
        let finish: @MainActor (Bool) -> Void = { [weak self] failed in
            guard let self, self.player === next else { return }
            self.stop()
            if failed { onError() }
        }
        statusWatch = item.observe(\.status) { [weak self] item, _ in
            let status = item.status
            Task { @MainActor in
                guard let self, self.player === next, self.loading else { return }
                if status == .failed { return finish(true) }
                guard status == .readyToPlay else { return }
                if from > 0 { await item.seek(to: CMTime(seconds: from, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
                guard self.player === next else { return }
                self.loading = false
                next.play()
            }
        }
        for (name, failed) in [(AVPlayerItem.didPlayToEndTimeNotification, false), (AVPlayerItem.failedToPlayToEndTimeNotification, true)] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: item, queue: .main) { _ in
                Task { @MainActor in finish(failed) }
            })
        }
    }
}

extension VoicePersonItem: @retroactive Identifiable {}

/// AI Passport, smart glasses, their recordings and the voices they recognize.
struct DevicesAndVoicesDestinationView: View {
    private struct SpeakerEdit: Identifiable {
        let recording: DeviceRecordingItem
        let speaker: RecordingSpeakerItem
        var id: String { "\(recording.id):\(speaker.name)" }
    }

    let store: DragonClawStore
    let openConversation: (_ id: String, _ title: String) -> Void

    @State private var tab = 0
    @State private var devices: [DeviceKeyItem]?
    @State private var voices: VoicePeopleOverviewResponse?
    @State private var recordings: [DeviceRecordingItem]?
    @State private var deviceTones: DeviceVoicesListResponse?
    @State private var toneLink = ""
    @State private var foundTone: DeviceFavoriteVoiceItem?
    @State private var searchingTone = false
    @State private var savingTone = false
    @State private var openRecording = ""
    @State private var notice = ""
    @State private var error = ""
    @State private var removeDevice: DeviceKeyItem?
    @State private var removePerson: VoicePersonItem?
    @State private var allowPerson: VoicePersonItem?
    @State private var renamePerson: VoicePersonItem?
    @State private var speakerEdit: SpeakerEdit?
    @State private var audio = SettingsAudioPlayer()
    @State private var pair = PairingModel()

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                Picker("", selection: $tab) {
                    Text(L10n.tr(lang, zh: "设备", en: "Devices")).tag(0)
                    Text(L10n.tr(lang, zh: "录音", en: "Recordings")).tag(1)
                    Text(L10n.tr(lang, zh: "声纹", en: "Voices")).tag(2)
                    Text(L10n.tr(lang, zh: "音色", en: "Tones")).tag(3)
                }
                .pickerStyle(.segmented)
                SettingsNotice(text: error, isError: true, palette: palette)
                SettingsNotice(text: notice, palette: palette)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            List {
                switch tab {
                case 0: deviceRows
                case 1: recordingRows
                case 2: voiceRows
                default: toneRows
                }
            }
            .settingsList(palette)
            .refreshable { await loadAll() }
        }
        .settingsPage(L10n.tr(lang, zh: "硬件设备与声纹", en: "Hardware & Voices"), palette)
        .task { await loadAll() }
        // On the page and not on the section: modifiers on a section are applied to each of its rows.
        .task(id: pair.pairing?.code) {
            await pair.wait(store, onPaired: { name in
                ok(L10n.tr(lang, zh: "“\(name)”配对成功", en: "\"\(name)\" is paired"))
                Task { await loadDevices() }
            }, onError: fail)
        }
        .onChange(of: tab) { notice = ""; error = "" }
        .onDisappear { audio.stop() }
        .sheet(item: $renamePerson) { person in
            VoiceNameForm(
                store: store,
                title: person.named ? L10n.tr(lang, zh: "给“\(person.name)”改名", en: "Rename \"\(person.name)\"") : L10n.tr(lang, zh: "“\(person.name)”是谁？", en: "Who is \"\(person.name)\"?"),
                initial: person.named ? person.name : "",
                known: knownNames(except: person.name)
            ) { name in
                voices = try await sdkCall { store.sdk.updateVoicePerson(token: store.token, personId: person.id, name: name, canAsk: nil, onSuccess: $0, onError: $1) }
                ok(L10n.tr(lang, zh: "已改成“\(name)”", en: "Renamed to \"\(name)\""))
                await loadRecordings()
            }
        }
        .sheet(item: $speakerEdit, onDismiss: { audio.stop() }) { edit in
            SpeakerNameForm(
                store: store,
                audio: audio,
                recording: edit.recording,
                speaker: edit.speaker,
                known: knownNames(except: edit.speaker.name),
                canLearn: voices?.available == true
            ) { message in
                ok(message)
                await loadVoices()
                await loadRecordings()
            }
        }
        .modifier(DeviceAlerts(
            lang: lang,
            removeDevice: $removeDevice,
            allowPerson: $allowPerson,
            removePerson: $removePerson,
            onRemoveDevice: { device in
                run(L10n.tr(lang, zh: "已删除", en: "Deleted")) {
                    let _: Any = try await sdkCall { store.sdk.revokeDeviceKey(token: store.token, deviceId: device.id, onSuccess: $0, onError: $1) }
                    await loadDevices()
                }
            },
            onAllow: { setCanAsk($0, true) },
            onRemovePerson: { person in
                run(L10n.tr(lang, zh: "已删除", en: "Deleted")) {
                    voices = try await sdkCall { store.sdk.deleteVoicePerson(token: store.token, personId: person.id, onSuccess: $0, onError: $1) }
                }
            }
        ))
    }

    // MARK: Devices

    @ViewBuilder
    private var deviceRows: some View {
        PairingSection(store: store, pair: pair, onError: fail)
        if let devices {
            if devices.isEmpty {
                Section { SettingsHint(L10n.tr(lang, zh: "还没有设备。", en: "No devices yet."), palette) }.settingsRows(palette)
            }
            ForEach(devices, id: \.id) { device in
                Section { deviceRow(device) } footer: {
                    if device.id == devices.last?.id {
                        Text(L10n.tr(lang, zh: "设备丢了就先停用：它会马上连不上你的账号，找回来再恢复，不用重新配对。", en: "Lost a device? Turn it off: it loses access at once. Turn it back on when you find it; no pairing needed."))
                    }
                }
                .settingsRows(palette)
            }
        } else if error.isEmpty {
            SettingsLoadingRow()
        }
    }

    private func deviceRow(_ device: DeviceKeyItem) -> some View {
        let kind = device.isGlasses ? L10n.tr(lang, zh: "智能眼镜", en: "Smart glasses") : "AI Passport"
        let used = SettingsTime.text(device.lastUsedAt?.int64Value)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 11) {
                Image(systemName: device.isGlasses ? "eyeglasses" : "person.text.rectangle")
                    .foregroundStyle(device.disabled ? palette.inkMuted : palette.accentStrong)
                    .frame(width: 26)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(device.name.isEmpty ? kind : device.name).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary).lineLimit(1)
                        if device.disabled { SettingsPill(L10n.tr(lang, zh: "已停用", en: "Off"), palette.danger) }
                    }
                    Text("\(kind) · \(used.isEmpty ? L10n.tr(lang, zh: "还没用过", en: "Never used") : L10n.tr(lang, zh: "上次使用 \(used)", en: "Last used \(used)"))")
                        .font(.caption)
                        .foregroundStyle(palette.inkMuted)
                }
            }
            WrapLayout(spacing: 8) {
                SettingsAction(title: L10n.tr(lang, zh: "发测试提醒", en: "Send test alert"), icon: "bell.and.waves.left.and.right", palette: palette) {
                    run(L10n.tr(lang, zh: "已发给“\(device.name)”，看看它有没有提醒", en: "Sent to \"\(device.name)\"; check that it shows up")) {
                        let _: Any = try await sdkCall { store.sdk.sendDeviceTestAlert(token: store.token, deviceId: device.id, onSuccess: $0, onError: $1) }
                    }
                }
                .disabled(device.disabled)
                SettingsAction(title: device.disabled ? L10n.tr(lang, zh: "恢复使用", en: "Turn on") : L10n.tr(lang, zh: "停用", en: "Turn off"), primary: device.disabled, palette: palette) {
                    let next = !device.disabled
                    run(next ? L10n.tr(lang, zh: "“\(device.name)”已停用，连不上你的账号了", en: "\"\(device.name)\" is off and can no longer reach your account") : L10n.tr(lang, zh: "“\(device.name)”已恢复", en: "\"\(device.name)\" is back on")) {
                        let _: Any = try await sdkCall { store.sdk.setDeviceDisabled(token: store.token, deviceId: device.id, disabled: next, onSuccess: $0, onError: $1) }
                        await loadDevices()
                    }
                }
                SettingsAction(title: L10n.tr(lang, zh: "删除", en: "Delete"), danger: true, palette: palette) { removeDevice = device }
            }
        }
        .padding(.vertical, 3)
    }

    // MARK: Recordings

    @ViewBuilder
    private var recordingRows: some View {
        if let recordings {
            Section {
                SettingsHint(
                    recordings.isEmpty
                        ? L10n.tr(lang, zh: "还没有录音。在设备上录一段长备忘，结束后这里会有总结。", en: "No recordings yet. Record a long memo on a device; its summary appears here.")
                        : L10n.tr(lang, zh: "听一段，认出是谁就起名字，文字稿和总结会一起改。", en: "Listen, then name the person: the transcript and the summary are updated."),
                    palette
                )
            }
            .settingsRows(palette)
            ForEach(recordings, id: \.id) { recording in
                Section {
                    recordingRow(recording)
                    ForEach(recording.speakers, id: \.name) { speakerRow(recording, $0) }
                }
                .settingsRows(palette)
            }
        } else if error.isEmpty {
            SettingsLoadingRow()
        }
    }

    private func recordingRow(_ recording: DeviceRecordingItem) -> some View {
        let open = openRecording == recording.id
        return VStack(alignment: .leading, spacing: 9) {
            VStack(alignment: .leading, spacing: 2) {
                Text(recording.title.isEmpty ? L10n.tr(lang, zh: "录音", en: "Recording") : recording.title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                Text(recording.origin == "glasses" ? L10n.tr(lang, zh: "用智能眼镜录的", en: "Recorded with smart glasses") : L10n.tr(lang, zh: "用 AI Passport 录的", en: "Recorded with AI Passport"))
                    .font(.caption)
                    .foregroundStyle(palette.inkMuted)
            }
            if recording.summary.isEmpty {
                SettingsHint(L10n.tr(lang, zh: "这段录音没有总结。", en: "This recording has no summary."), palette)
            } else {
                Text(recording.summary).font(.footnote).foregroundStyle(palette.inkSecondary).lineLimit(open ? nil : 3)
            }
            if open {
                bullets(L10n.tr(lang, zh: "要点", en: "Key points"), recording.points)
                bullets(L10n.tr(lang, zh: "待办", en: "To do"), recording.todos)
            }
            WrapLayout(spacing: 8) {
                playButton("rec:\(recording.id)", L10n.tr(lang, zh: "播放", en: "Play")) {
                    play("rec:\(recording.id)", store.sdk.buildDeviceRecordingUrl(recordingId: recording.id))
                }
                if !recording.points.isEmpty || !recording.todos.isEmpty || recording.summary.count > 60 {
                    SettingsAction(title: open ? L10n.tr(lang, zh: "收起", en: "Less") : L10n.tr(lang, zh: "看完整总结", en: "Full summary"), palette: palette) {
                        withAnimation(.snappy) { openRecording = open ? "" : recording.id }
                    }
                }
                if !recording.sessionId.isEmpty {
                    SettingsAction(title: L10n.tr(lang, zh: "打开对话", en: "Open chat"), palette: palette) {
                        audio.stop()
                        openConversation(recording.sessionId, recording.title)
                    }
                }
            }
        }
        .padding(.vertical, 3)
    }

    @ViewBuilder
    private func bullets(_ title: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(palette.inkMuted)
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Text("•").foregroundStyle(palette.accentStrong)
                        Text(item).foregroundStyle(palette.inkSecondary)
                    }
                    .font(.footnote)
                }
            }
        }
    }

    private func speakerRow(_ recording: DeviceRecordingItem, _ speaker: RecordingSpeakerItem) -> some View {
        let clip = "rec:\(recording.id):\(speaker.name)"
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text(speaker.name).font(.footnote.weight(.semibold)).foregroundStyle(palette.inkPrimary).lineLimit(1)
                Text(L10n.tr(lang, zh: "\(speaker.count) 段", en: "\(speaker.count) lines")).font(.caption2).foregroundStyle(palette.inkMuted)
            }
            Spacer(minLength: 4)
            playButton(clip, L10n.tr(lang, zh: "听一段", en: "Listen")) { play(clip, recording, speaker) }
            SettingsAction(title: speaker.unknown ? L10n.tr(lang, zh: "起名字", en: "Name") : L10n.tr(lang, zh: "改名", en: "Rename"), palette: palette) {
                audio.stop()
                speakerEdit = SpeakerEdit(recording: recording, speaker: speaker)
            }
        }
    }

    // MARK: Voices

    @ViewBuilder
    private var voiceRows: some View {
        if let voices {
            Section {
                if !voices.available {
                    SettingsNotice(text: L10n.tr(lang, zh: "电脑上还没装声纹组件，暂时认不出人。", en: "The voiceprint component is not installed on the computer, so nobody can be recognized yet."), isError: true, palette: palette)
                }
                SettingsHint(
                    voices.people.isEmpty
                        ? L10n.tr(lang, zh: "名单还是空的。可以在眼镜的手机页面里录，也可以给录音里的人起名字。", en: "The list is empty. Record a voice in the glasses app, or name someone in a recording.")
                        : L10n.tr(lang, zh: "录音里会认出名单上的人。声音只存在你的电脑上，不想留的可以删除。", en: "People on this list are recognized in recordings. Voices stay on your computer; delete any you do not want."),
                    palette
                )
            }
            .settingsRows(palette)
            ForEach(voices.people.filter { $0.named } + voices.people.filter { !$0.named }, id: \.id) { person in
                Section { voiceRow(person) }.settingsRows(palette)
            }
        } else if error.isEmpty {
            SettingsLoadingRow()
        }
    }

    @ViewBuilder
    private func voiceRow(_ person: VoicePersonItem) -> some View {
        let key = "voice:\(person.id)"
        var seen = Set<String>()
        let sources = person.prints
            .map { $0.source == "glasses" ? L10n.tr(lang, zh: "眼镜", en: "glasses") : "AI Passport" }
            .filter { seen.insert($0).inserted }
            .joined(separator: L10n.tr(lang, zh: "、", en: ", "))
        let totalSamples = person.prints.reduce(0) { $0 + max(1, Int($1.sampleCount)) }
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 11) {
                Image(systemName: person.named ? "person.wave.2.fill" : "questionmark.circle")
                    .foregroundStyle(person.named ? palette.accentStrong : palette.warning)
                    .frame(width: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text(person.name).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                    Text([
                        sources.isEmpty ? L10n.tr(lang, zh: "还没录声纹", en: "No voiceprint yet") : L10n.tr(lang, zh: "声纹来自\(sources)", en: "Voiceprint from \(sources)"),
                        totalSamples > 1 ? L10n.tr(lang, zh: "已融合 \(totalSamples) 组样本", en: "\(totalSamples) samples") : "",
                        person.named ? "" : L10n.tr(lang, zh: "起名后所有录音一起改", en: "naming updates every recording")
                    ].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(palette.inkMuted)
                }
            }
            WrapLayout(spacing: 8) {
                if let print = person.prints.first(where: { $0.sample }) {
                    playButton(key, L10n.tr(lang, zh: "听声音", en: "Listen")) { play(key, store.sdk.buildVoiceSampleUrl(personId: person.id, source: print.source)) }
                } else if let heard = heard(person.name) {
                    playButton(key, L10n.tr(lang, zh: "听声音", en: "Listen")) { play(key, heard.0, heard.1) }
                }
                SettingsAction(title: person.named ? L10n.tr(lang, zh: "改名", en: "Rename") : L10n.tr(lang, zh: "起名字", en: "Name"), palette: palette) { audio.stop(); renamePerson = person }
                SettingsAction(title: L10n.tr(lang, zh: "删除", en: "Delete"), danger: true, palette: palette) { audio.stop(); removePerson = person }
            }
        }
        .padding(.vertical, 3)
        if person.named {
            Toggle(isOn: Binding(get: { person.canAsk }, set: { if $0 { allowPerson = person } else { setCanAsk(person, false) } })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L10n.tr(lang, zh: "允许提问", en: "May ask questions")).font(.footnote).foregroundStyle(palette.inkPrimary)
                    Text(person.canAsk ? L10n.tr(lang, zh: "对眼镜说话就能让 Dragon Claw 做事", en: "Can give Dragon Claw work through the glasses") : L10n.tr(lang, zh: "只认名字，不能提问", en: "Recognized only, cannot ask"))
                        .font(.caption)
                        .foregroundStyle(palette.inkMuted)
                }
            }
            .tint(palette.accentStrong)
        }
    }

    /// Someone without a stored sample may still be heard in a recording.
    private func heard(_ name: String) -> (DeviceRecordingItem, RecordingSpeakerItem)? {
        for recording in recordings ?? [] {
            if let speaker = recording.speakers.first(where: { $0.name == name }) { return (recording, speaker) }
        }
        return nil
    }

    private func knownNames(except name: String) -> [String] {
        (voices?.people ?? []).filter { $0.named && $0.name != name }.map { $0.name }
    }

    // MARK: Actions

    private func playButton(_ key: String, _ title: String, _ action: @escaping () -> Void) -> some View {
        SettingsPlayButton(audio: audio, key: key, title: title, store: store, action: action)
    }

    private func play(_ id: String, _ address: String) {
        audio.toggle(id, address: address, token: store.token) { fail(L10n.tr(lang, zh: "这段声音放不出来", en: "This audio cannot be played")) }
    }

    private func play(_ id: String, _ recording: DeviceRecordingItem, _ speaker: RecordingSpeakerItem) {
        audio.playClip(id, recording, speaker, store) { fail(L10n.tr(lang, zh: "这段声音放不出来", en: "This audio cannot be played")) }
    }

    private func ok(_ message: String) { notice = message; error = "" }
    private func fail(_ message: String) { error = message; notice = "" }

    private func run(_ done: String, _ call: @escaping () async throws -> Void) {
        Task {
            do { try await call(); ok(done) } catch let failure { fail(failure.localizedDescription) }
        }
    }

    private func setCanAsk(_ person: VoicePersonItem, _ next: Bool) {
        run(next ? L10n.tr(lang, zh: "“\(person.name)”可以提问了", en: "\"\(person.name)\" can now ask") : L10n.tr(lang, zh: "“\(person.name)”不能提问了", en: "\"\(person.name)\" can no longer ask")) {
            voices = try await sdkCall { store.sdk.updateVoicePerson(token: store.token, personId: person.id, name: nil, canAsk: KotlinBoolean(value: next), onSuccess: $0, onError: $1) }
        }
    }

    // MARK: Fish Audio Reading Voices & Favorites

    @ViewBuilder
    private var toneRows: some View {
        Section {
            if !store.readAloudVoices.isEmpty {
                Picker(L10n.tr(lang, zh: "手机与网页默认朗读音色", en: "Default Voice (Mobile & Web)"), selection: Binding(
                    get: { store.selectedVoicePersona },
                    set: { next in
                        store.updateVoicePersona(next)
                        ok(L10n.tr(lang, zh: "已保存默认朗读音色并同步到服务器", en: "Default reading voice synced to server"))
                    }
                )) {
                    ForEach(store.readAloudVoices, id: \.id) { voice in
                        Text(voice.localizedLabel(language: lang)).tag(voice.id)
                    }
                }
                .tint(palette.accentStrong)
                SettingsHint(L10n.tr(lang, zh: "保存在服务器，优先使用 Fish Audio 自然语音，手机与网页自动同步。", en: "Stored on server and synced across Mobile & Web using Fish Audio."), palette)
            } else {
                SettingsHint(L10n.tr(lang, zh: "尚未加载到 Fish Audio 音色列表，请下拉刷新或检查保险箱中的 FISH_AUDIO_API_KEY。", en: "No Fish Audio voices loaded. Pull to refresh or check FISH_AUDIO_API_KEY in Vault."), palette)
            }
        } header: {
            Text(L10n.tr(lang, zh: "默认朗读音色", en: "Default Reading Voice"))
        }
        .settingsRows(palette)

        Section {
            if let tones = deviceTones {
                let remaining = max(0, Int(tones.max) - tones.voices.count - tones.own.count)
                SettingsHint(L10n.tr(lang, zh: "粘贴 Fish Audio 公开音色链接后，手机、网页、AI Passport 和眼镜均可使用。还可添加 \(remaining) 个。", en: "Paste a public Fish Audio voice link to use it across Mobile, Web, AI Passport & glasses. \(remaining) slots left."), palette)

                ForEach(tones.own, id: \.id) { item in
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.name).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                            Text(L10n.tr(lang, zh: "自建音色（在 Fish Audio 管理）", en: "Your own voice (managed on Fish Audio)"))
                                .font(.caption2).foregroundStyle(palette.inkMuted)
                        }
                        Spacer()
                        Button {
                            store.updateVoicePersona(item.id)
                            ok(L10n.tr(lang, zh: "已设为默认朗读音色：\(item.name)", en: "Set default voice: \(item.name)"))
                        } label: {
                            Text(store.selectedVoicePersona == item.id ? L10n.tr(lang, zh: "当前默认", en: "Default") : L10n.tr(lang, zh: "设为默认", en: "Use"))
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(store.selectedVoicePersona == item.id ? palette.inkMuted : palette.accentStrong)
                                .padding(.horizontal, 9).padding(.vertical, 5)
                                .background(palette.chipSurface, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }

                ForEach(tones.voices, id: \.id) { item in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.title.isEmpty ? item.name : item.title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                                Text(item.author.isEmpty ? L10n.tr(lang, zh: "Fish Audio 收藏音色", en: "Saved Fish Audio voice") : L10n.tr(lang, zh: "作者：\(item.author)", en: "By \(item.author)"))
                                    .font(.caption2).foregroundStyle(palette.inkMuted)
                            }
                            Spacer()
                        }
                        HStack(spacing: 8) {
                            if !item.sample.isEmpty {
                                playButton("tone:\(item.id)", L10n.tr(lang, zh: "试听", en: "Listen")) {
                                    audio.toggle("tone:\(item.id)", address: item.sample, token: "") {
                                        fail(L10n.tr(lang, zh: "样音暂时无法播放", en: "Sample unavailable"))
                                    }
                                }
                            }
                            SettingsAction(
                                title: store.selectedVoicePersona == item.id ? L10n.tr(lang, zh: "当前默认", en: "Default") : L10n.tr(lang, zh: "设为默认", en: "Set Default"),
                                palette: palette
                            ) {
                                store.updateVoicePersona(item.id)
                                ok(L10n.tr(lang, zh: "已设为默认朗读音色：\(item.name)", en: "Set default voice: \(item.name)"))
                            }
                            Spacer()
                            Button {
                                removeFavoriteTone(item)
                            } label: {
                                Image(systemName: "trash").font(.caption.weight(.semibold)).foregroundStyle(palette.danger).padding(6)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 3)
                }

                if let found = foundTone {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(found.title.isEmpty ? found.name : found.title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.inkPrimary)
                        if !found.author.isEmpty {
                            Text(L10n.tr(lang, zh: "作者：\(found.author)", en: "By \(found.author)")).font(.caption2).foregroundStyle(palette.inkMuted)
                        }
                        HStack(spacing: 8) {
                            if !found.sample.isEmpty {
                                playButton("tone:found:\(found.id)", L10n.tr(lang, zh: "试听", en: "Listen")) {
                                    audio.toggle("tone:found:\(found.id)", address: found.sample, token: "") {
                                        fail(L10n.tr(lang, zh: "样音暂时无法播放", en: "Sample unavailable"))
                                    }
                                }
                            }
                            Button {
                                addFoundTone(found)
                            } label: {
                                Text(savingTone ? L10n.tr(lang, zh: "添加中…", en: "Adding…") : L10n.tr(lang, zh: "加入收藏", en: "Add"))
                                    .font(.caption.weight(.semibold)).foregroundStyle(.white)
                                    .padding(.horizontal, 12).padding(.vertical, 6)
                                    .background(palette.accentStrong, in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .disabled(savingTone)

                            Button {
                                foundTone = nil
                            } label: {
                                Text(L10n.tr(lang, zh: "取消", en: "Cancel")).font(.caption).foregroundStyle(palette.inkMuted)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 4)
                } else if remaining > 0 {
                    HStack(spacing: 8) {
                        TextField(L10n.tr(lang, zh: "粘贴 Fish Audio 音色页链接或 ID", en: "Paste Fish Audio voice link or ID"), text: $toneLink)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button {
                            searchTone()
                        } label: {
                            if searchingTone {
                                ProgressView().controlSize(.mini)
                            } else {
                                Text(L10n.tr(lang, zh: "查找", en: "Find"))
                                    .font(.caption.weight(.semibold)).foregroundStyle(palette.accentStrong)
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(searchingTone || toneLink.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            } else {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
        } header: {
            Text(L10n.tr(lang, zh: "自建与收藏音色", en: "My & Saved Voices"))
        }
        .settingsRows(palette)
    }

    private func loadAll() async {
        error = ""
        store.loadReadAloudVoices()
        async let first: Void = loadDevices()
        async let second: Void = loadVoices()
        async let third: Void = loadRecordings()
        async let fourth: Void = loadDeviceTones()
        _ = await (first, second, third, fourth)
    }

    private func loadDeviceTones() async {
        do { deviceTones = try await sdkCall { store.sdk.fetchDeviceVoices(token: store.token, onSuccess: $0, onError: $1) } } catch { }
    }

    private func searchTone() {
        let link = toneLink.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !link.isEmpty else { return }
        searchingTone = true
        error = ""
        notice = ""
        Task {
            do {
                let item: DeviceFavoriteVoiceItem = try await sdkCall { store.sdk.findDeviceFavoriteVoice(token: store.token, link: link, onSuccess: $0, onError: $1) }
                foundTone = item
            } catch let failure {
                fail(failure.localizedDescription)
            }
            searchingTone = false
        }
    }

    private func addFoundTone(_ item: DeviceFavoriteVoiceItem) {
        savingTone = true
        error = ""
        Task {
            do {
                let _: DeviceFavoriteVoiceItem = try await sdkCall { store.sdk.addDeviceFavoriteVoice(token: store.token, link: item.id, onSuccess: $0, onError: $1) }
                foundTone = nil
                toneLink = ""
                await loadDeviceTones()
                store.loadReadAloudVoices()
                ok(L10n.tr(lang, zh: "已收藏音色「\(item.name)」，手机、网页和硬件设备均可选用", en: "Saved \"\(item.name)\" across Mobile, Web & devices"))
            } catch let failure {
                fail(failure.localizedDescription)
            }
            savingTone = false
        }
    }

    private func removeFavoriteTone(_ item: DeviceFavoriteVoiceItem) {
        run(L10n.tr(lang, zh: "已删除收藏音色", en: "Removed saved voice")) {
            let _: SimpleSuccessResponse = try await sdkCall { store.sdk.removeDeviceFavoriteVoice(token: store.token, voiceId: item.id, onSuccess: $0, onError: $1) }
            await loadDeviceTones()
            store.loadReadAloudVoices()
        }
    }

    private func loadDevices() async {
        do {
            let answer: DeviceKeysResponse = try await sdkCall { store.sdk.fetchDeviceKeys(token: store.token, onSuccess: $0, onError: $1) }
            devices = answer.devices.filter { !$0.revoked }
        } catch let failure { fail(failure.localizedDescription) }
    }

    private func loadVoices() async {
        do { voices = try await sdkCall { store.sdk.fetchVoicePeople(token: store.token, onSuccess: $0, onError: $1) } } catch let failure { fail(failure.localizedDescription) }
    }

    private func loadRecordings() async {
        do {
            let answer: DeviceRecordingsResponse = try await sdkCall { store.sdk.fetchDeviceRecordings(token: store.token, onSuccess: $0, onError: $1) }
            recordings = answer.recordings
        } catch let failure { fail(failure.localizedDescription) }
    }
}

private extension SettingsAudioPlayer {
    /// At most 15 seconds: enough to tell who is speaking.
    func playClip(_ id: String, _ recording: DeviceRecordingItem, _ speaker: RecordingSpeakerItem, _ store: DragonClawStore, onError: @escaping () -> Void) {
        toggle(id, address: store.sdk.buildDeviceRecordingUrl(recordingId: recording.id), token: store.token, from: speaker.at, until: min(speaker.end, speaker.at + 15), onError: onError)
    }
}

private struct SettingsPlayButton: View {
    let audio: SettingsAudioPlayer
    let key: String
    let title: String
    let store: DragonClawStore
    let action: () -> Void

    var body: some View {
        let mine = audio.key == key
        SettingsAction(
            title: mine && !audio.loading ? L10n.tr(store.language, zh: "停止", en: "Stop") : title,
            icon: mine ? "stop.fill" : "play.fill",
            palette: store.palette,
            action: action
        )
        .opacity(mine && audio.loading ? 0.6 : 1)
    }
}

/// The three questions asked before something is deleted or allowed.
private struct DeviceAlerts: ViewModifier {
    let lang: String
    @Binding var removeDevice: DeviceKeyItem?
    @Binding var allowPerson: VoicePersonItem?
    @Binding var removePerson: VoicePersonItem?
    let onRemoveDevice: (DeviceKeyItem) -> Void
    let onAllow: (VoicePersonItem) -> Void
    let onRemovePerson: (VoicePersonItem) -> Void

    private func shown<Item>(_ item: Binding<Item?>) -> Binding<Bool> {
        Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
    }

    func body(content: Content) -> some View {
        content
            .alert(L10n.tr(lang, zh: "删除“\(removeDevice?.name ?? "")”？", en: "Delete \"\(removeDevice?.name ?? "")\"?"), isPresented: shown($removeDevice), presenting: removeDevice) { device in
                Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) {}
                Button(L10n.tr(lang, zh: "删除", en: "Delete"), role: .destructive) { onRemoveDevice(device) }
            } message: { _ in
                Text(L10n.tr(lang, zh: "它会马上连不上你的账号，以后要用得重新配对。只是暂时找不到的话，用“停用”就行。", en: "It loses access at once and must be paired again to come back. If it is only misplaced, turn it off instead."))
            }
            .alert(L10n.tr(lang, zh: "允许“\(allowPerson?.name ?? "")”提问？", en: "Let \"\(allowPerson?.name ?? "")\" ask questions?"), isPresented: shown($allowPerson), presenting: allowPerson) { person in
                Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) {}
                Button(L10n.tr(lang, zh: "允许", en: "Allow")) { onAllow(person) }
            } message: { _ in
                Text(L10n.tr(lang, zh: "打开后，这个人对眼镜说话就能让 Dragon Claw 操作你的电脑。声纹可能认错。", en: "This person will be able to control your computer through the glasses. Voices can be mistaken."))
            }
            .alert(L10n.tr(lang, zh: "删除“\(removePerson?.name ?? "")”？", en: "Delete \"\(removePerson?.name ?? "")\"?"), isPresented: shown($removePerson), presenting: removePerson) { person in
                Button(L10n.tr(lang, zh: "取消", en: "Cancel"), role: .cancel) {}
                Button(L10n.tr(lang, zh: "删除", en: "Delete"), role: .destructive) { onRemovePerson(person) }
            } message: { _ in
                Text(L10n.tr(lang, zh: "声纹会一起删掉，不能恢复。", en: "The voiceprint is deleted too and cannot be restored."))
            }
    }
}

// MARK: - Pairing

@MainActor
@Observable
private final class PairingModel {
    var name = ""
    var kind = "passport"
    var pairing: DevicePairingStartResponse?
    var starting = ""
    var copied = false
    var minutes = 10

    /// The server decides when a code is used or expired. Joining the device's hotspot
    /// cuts this phone off for a while, so a failed check is simply tried again.
    func wait(_ store: DragonClawStore, onPaired: (String) -> Void, onError: (String) -> Void) async {
        guard let current = pairing else { return }
        while !Task.isCancelled {
            minutes = min(10, max(1, Int(ceil((Double(current.expiresAt) / 1000 - Date().timeIntervalSince1970) / 60))))
            try? await Task.sleep(for: .milliseconds(2500))
            if Task.isCancelled { return }
            guard let status: DevicePairingStatusResponse = try? await sdkCall({ store.sdk.fetchDevicePairingStatus(token: store.token, onSuccess: $0, onError: $1) }), pairing?.code == current.code else { continue }
            if status.state == "done" {
                pairing = nil
                name = ""
                let paired = status.device?.name ?? ""
                onPaired(paired.isEmpty ? L10n.tr(store.language, zh: "新设备", en: "New device") : paired)
            } else if status.state == "expired" || status.state == "none" {
                pairing = nil
                onError(L10n.tr(store.language, zh: "配对码过期了，重新生成一个。", en: "The pairing code expired. Create a new one."))
            }
        }
    }
}

private struct PairingSection: View {
    private static let setupPage = "http://192.168.4.1/#pair="

    let store: DragonClawStore
    @Bindable var pair: PairingModel
    let onError: (String) -> Void

    @Environment(\.openURL) private var openURL

    private var palette: DragonClawPalette { store.palette }
    private var lang: String { store.language }

    var body: some View {
        Section {
            if let pairing = pair.pairing { waiting(pairing) } else { start }
        } header: {
            Text(L10n.tr(lang, zh: "添加设备", en: "Add a device"))
        }
        .settingsRows(palette)
    }

    @ViewBuilder
    private var start: some View {
        TextField(L10n.tr(lang, zh: "名字（可以不填），例如：卧室", en: "Name (optional), e.g. Bedroom"), text: $pair.name).font(.subheadline)
        WrapLayout(spacing: 8) {
            SettingsAction(title: "AI Passport", icon: "plus", busy: pair.starting == "passport", primary: true, palette: palette) { begin("passport") }
            SettingsAction(title: L10n.tr(lang, zh: "智能眼镜", en: "Smart glasses"), icon: "plus", busy: pair.starting == "glasses", primary: true, palette: palette) { begin("glasses") }
        }
        .disabled(!pair.starting.isEmpty)
        .padding(.vertical, 2)
    }

    @ViewBuilder
    private func waiting(_ current: DevicePairingStartResponse) -> some View {
        let glasses = pair.kind == "glasses"
        VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 9) {
                ProgressView().controlSize(.small)
                Text(glasses ? L10n.tr(lang, zh: "等待眼镜连接…", en: "Waiting for the glasses…") : L10n.tr(lang, zh: "等待设备连接…", en: "Waiting for the device…"))
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(palette.inkPrimary)
            }
            ForEach(Array(steps(glasses).enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text("\(index + 1).").fontWeight(.bold).foregroundStyle(palette.accentStrong)
                    Text(step).foregroundStyle(palette.inkSecondary)
                }
                .font(.footnote)
            }
            WrapLayout(spacing: 8) {
                if !glasses {
                    SettingsAction(title: L10n.tr(lang, zh: "打开配网页", en: "Open setup page"), icon: "arrow.up.right.square", primary: true, palette: palette) {
                        if let url = URL(string: Self.setupPage + current.code) { openURL(url) }
                    }
                }
                SettingsAction(title: pair.copied ? L10n.tr(lang, zh: "已复制", en: "Copied") : L10n.tr(lang, zh: "复制配对码", en: "Copy code"), icon: pair.copied ? "checkmark" : "doc.on.doc", primary: glasses, palette: palette) {
                    SettingsClipboard.copySensitive(current.code)
                    pair.copied = true
                }
                SettingsAction(title: L10n.tr(lang, zh: "取消", en: "Cancel"), danger: true, palette: palette) {
                    pair.pairing = nil
                    Task {
                        do { let _: Any = try await sdkCall { store.sdk.cancelDevicePairing(token: store.token, onSuccess: $0, onError: $1) } } catch let failure { onError(failure.localizedDescription) }
                    }
                }
            }
        }
        .padding(.vertical, 3)
        VStack(alignment: .leading, spacing: 9) {
            SettingsHint(
                glasses
                    ? L10n.tr(lang, zh: "雷鸟 App 在别的手机上？在那边点“扫码添加”，扫这个码：", en: "Is the RayNeo app on another phone? Tap 扫码添加 (Scan to add) there and scan this:")
                    : L10n.tr(lang, zh: "想用别的手机配网，让它连上热点后扫这个码：", en: "To use another phone, join the hotspot with it and scan this:"),
                palette
            )
            QrCodeImage(text: glasses ? current.code : Self.setupPage + current.code)
                .frame(width: 208, height: 208)
                .frame(maxWidth: .infinity)
                .accessibilityLabel(L10n.tr(lang, zh: "配对二维码", en: "Pairing QR code"))
            Text(current.code).font(.caption2.monospaced()).foregroundStyle(palette.inkMuted).textSelection(.enabled)
            SettingsHint(L10n.tr(lang, zh: "还有 \(pair.minutes) 分钟有效，只能用一次。别发给别人：谁先用，谁就能连上你的账号。", en: "Valid for \(pair.minutes) more min, one use only. Do not share it: whoever uses it first gets access to your account."), palette)
        }
        .padding(.vertical, 3)
    }

    private func steps(_ glasses: Bool) -> [String] {
        glasses ? [
            L10n.tr(lang, zh: "点“复制配对码”。", en: "Tap Copy code."),
            L10n.tr(lang, zh: "在雷鸟 App 里打开眼镜应用“Dragon Claw”，进入“配置”。", en: "In the RayNeo app, open the Dragon Claw glasses app and go to 配置 (Settings)."),
            L10n.tr(lang, zh: "粘贴到“配对码或设备钥匙”里，点“保存并连接”。", en: "Paste it into 配对码或设备钥匙 and tap 保存并连接 (Save and connect).")
        ] : [
            L10n.tr(lang, zh: "新设备开机会显示二维码，用相机扫它，连上设备的热点。用过的设备：长按上键 → 设置 → 配网和配对。", en: "A new device shows a QR code: scan it with the camera to join its hotspot. On a device already in use: hold Up → Settings → Wi-Fi and pairing."),
            L10n.tr(lang, zh: "回到这里点“打开配网页”，配对码已经填好。", en: "Come back here and tap Open setup page; the code is already filled in."),
            L10n.tr(lang, zh: "选 Wi-Fi、填密码，保存。", en: "Choose the Wi-Fi, enter its password and save.")
        ]
    }

    private func begin(_ next: String) {
        pair.starting = next
        pair.kind = next
        pair.copied = false
        let fallback = next == "glasses" ? L10n.tr(lang, zh: "智能眼镜", en: "Smart glasses") : "AI Passport"
        let typed = String(pair.name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
        Task {
            do {
                pair.pairing = try await sdkCall { store.sdk.startDevicePairing(token: store.token, name: typed.isEmpty ? fallback : typed, kind: next, onSuccess: $0, onError: $1) }
            } catch let failure {
                onError(failure.localizedDescription)
            }
            pair.starting = ""
        }
    }
}

// MARK: - Naming a voice

/// Renaming also rewrites the transcript and the summary, so it can take a few seconds.
private struct VoiceNameForm<Extra: View>: View {
    static var nameLimit: Int { 12 }

    let store: DragonClawStore
    let title: String
    let initial: String
    let known: [String]
    let save: (String) async throws -> Void
    let extra: Extra

    @State private var name: String
    @FocusState private var focused: Bool

    init(store: DragonClawStore, title: String, initial: String, known: [String], save: @escaping (String) async throws -> Void, @ViewBuilder extra: () -> Extra) {
        self.store = store
        self.title = title
        self.initial = initial
        self.known = known
        self.save = save
        self.extra = extra()
        _name = State(initialValue: initial)
    }

    var body: some View {
        let lang = store.language
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        SettingsForm(
            title: title,
            confirm: L10n.tr(lang, zh: "保存", en: "Save"),
            ready: !typed.isEmpty && typed != initial,
            store: store,
            busyHint: L10n.tr(lang, zh: "正在改名并重写总结，要几秒钟…", en: "Renaming and rewriting the summary; this takes a few seconds…")
        ) {
            try await save(typed)
        } content: {
            TextField(L10n.tr(lang, zh: "名字", en: "Name"), text: $name)
                .focused($focused)
                .autocorrectionDisabled()
                .onChange(of: name) { _, next in if next.count > Self.nameLimit { name = String(next.prefix(Self.nameLimit)) } }
            if !known.isEmpty {
                WrapLayout(spacing: 7) {
                    ForEach(known, id: \.self) { item in
                        SettingsChip(title: item, selected: typed == item, palette: store.palette) { name = item; focused = false }
                    }
                }
                .padding(.vertical, 2)
            }
            extra
        }
        .onAppear { focused = true }
    }
}

private extension VoiceNameForm where Extra == EmptyView {
    init(store: DragonClawStore, title: String, initial: String, known: [String], save: @escaping (String) async throws -> Void) {
        self.init(store: store, title: title, initial: initial, known: known, save: save) { EmptyView() }
    }
}

private struct SpeakerNameForm: View {
    let store: DragonClawStore
    let audio: SettingsAudioPlayer
    let recording: DeviceRecordingItem
    let speaker: RecordingSpeakerItem
    let known: [String]
    let canLearn: Bool
    let onSaved: (String) async -> Void

    @State private var check: SpeakerCheckResponse?
    @State private var learn = false
    @State private var canAsk = false
    @State private var playError = ""

    var body: some View {
        let lang = store.language
        let palette = store.palette
        let key = "edit:\(recording.id):\(speaker.name)"
        VoiceNameForm(
            store: store,
            title: speaker.unknown ? L10n.tr(lang, zh: "“\(speaker.name)”是谁？", en: "Who is \"\(speaker.name)\"?") : L10n.tr(lang, zh: "把“\(speaker.name)”改成谁？", en: "Who should \"\(speaker.name)\" be?"),
            initial: "",
            known: known
        ) { name in
            let result: RenameRecordingSpeakerResponse = try await sdkCall {
                store.sdk.renameRecordingSpeaker(token: store.token, recordingId: recording.id, from: speaker.name, to: name, index: nil, learn: learn, canAsk: learn && canAsk, onSuccess: $0, onError: $1)
            }
            let message = result.message ?? ""
            await onSaved(message.isEmpty ? L10n.tr(lang, zh: "已改成“\(name)”", en: "Renamed to \"\(name)\"") : message)
        } extra: {
            SettingsPlayButton(audio: audio, key: key, title: L10n.tr(lang, zh: "听一段", en: "Listen"), store: store) {
                playError = ""
                audio.playClip(key, recording, speaker, store) { playError = L10n.tr(lang, zh: "这段声音放不出来", en: "This audio cannot be played") }
            }
            if !playError.isEmpty { SettingsNotice(text: playError, isError: true, palette: palette) }
            if canLearn {
                if let check, !check.can {
                    SettingsHint(L10n.tr(lang, zh: "不能记住这个声音：\(check.message)", en: "This voice cannot be remembered: \(check.message)"), palette)
                } else {
                    Toggle(isOn: $learn) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.tr(lang, zh: "记住或强化这个声音，以后认得更准", en: "Remember or refine this voice for better accuracy")).font(.subheadline)
                            if check == nil { SettingsHint(L10n.tr(lang, zh: "正在检查够不够清楚…", en: "Checking whether it is clear enough…"), palette) }
                        }
                    }
                    .tint(palette.accentStrong)
                    .disabled(check == nil)
                    if learn {
                        Toggle(isOn: $canAsk) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.tr(lang, zh: "允许这个人提问", en: "Let this person ask questions")).font(.subheadline)
                                SettingsHint(L10n.tr(lang, zh: "能用说话操作你的电脑，声纹也可能认错", en: "They can control your computer by voice, and voices can be mistaken"), palette)
                            }
                        }
                        .tint(palette.accentStrong)
                    }
                }
            }
        }
        .task {
            guard canLearn else { return }
            do {
                let answer: SpeakerCheckResponse = try await sdkCall { store.sdk.checkRecordingSpeaker(token: store.token, recordingId: recording.id, name: speaker.name, onSuccess: $0, onError: $1) }
                check = answer
                learn = answer.can
            } catch let failure {
                check = SpeakerCheckResponse(can: false, message: failure.localizedDescription)
            }
        }
    }
}

/// 对话内点击录音逐段说话人后弹出的试听、改名与声纹学习面板（与 Web 端 `ToolsVoiceNames.rename` 一致）。
struct ChatRecordingSpeakerSheet: View {
    let store: DragonClawStore
    let audio: SettingsAudioPlayer
    let recordingId: String
    let line: RecordingTranscriptLine
    let onSaved: (String) -> Void

    @State private var voices: VoicePeopleOverviewResponse?
    @State private var check: SpeakerCheckResponse?
    @State private var onlyThisLine = false
    @State private var learn = false
    @State private var canAsk = false
    @State private var playError = ""

    private var knownNames: [String] {
        (voices?.people ?? []).filter { $0.named && $0.name != line.speaker }.map { $0.name }
    }

    var body: some View {
        let lang = store.language
        let palette = store.palette
        let clipKey = "chat-edit:\(recordingId):\(line.index)"
        let canChooseScope = line.speakerLineCount >= 2
        let canLearn = (voices?.available == true) && !onlyThisLine

        VoiceNameForm(
            store: store,
            title: line.isUnknownSpeaker
                ? L10n.tr(lang, zh: "“\(line.speaker)”是谁？", en: "Who is \"\(line.speaker)\"?")
                : L10n.tr(lang, zh: "把“\(line.speaker)”改成谁？", en: "Who should \"\(line.speaker)\" be?"),
            initial: "",
            known: knownNames
        ) { name in
            let indexArg: KotlinInt? = (canChooseScope && onlyThisLine) ? KotlinInt(int: Int32(line.index)) : nil
            let shouldLearn = canLearn && learn
            let result: RenameRecordingSpeakerResponse = try await sdkCall {
                store.sdk.renameRecordingSpeaker(
                    token: store.token,
                    recordingId: recordingId,
                    from: line.speaker,
                    to: name,
                    index: indexArg,
                    learn: shouldLearn,
                    canAsk: shouldLearn && canAsk,
                    onSuccess: $0,
                    onError: $1
                )
            }
            let msg = (result.message ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            onSaved(msg.isEmpty ? L10n.tr(lang, zh: "已改成“\(name)”", en: "Renamed to \"\(name)\"") : msg)
        } extra: {
            HStack(spacing: 10) {
                SettingsPlayButton(
                    audio: audio,
                    key: clipKey,
                    title: L10n.tr(lang, zh: "听这一段（\(line.timeLabel)）", en: "Listen (\(line.timeLabel))"),
                    store: store
                ) {
                    playError = ""
                    let until = min(line.endSeconds, line.startSeconds + 15.0)
                    audio.toggle(
                        clipKey,
                        address: store.sdk.buildDeviceRecordingUrl(recordingId: recordingId),
                        token: store.token,
                        from: line.startSeconds,
                        until: until
                    ) {
                        playError = L10n.tr(lang, zh: "这段声音放不出来", en: "This audio cannot be played")
                    }
                }
                Spacer(minLength: 0)
            }
            if !playError.isEmpty {
                SettingsNotice(text: playError, isError: true, palette: palette)
            }
            if !line.text.isEmpty {
                Text(line.text)
                    .font(.caption)
                    .foregroundStyle(palette.inkSecondary)
                    .lineLimit(3)
                    .padding(.vertical, 2)
            }
            if canChooseScope {
                Picker("", selection: $onlyThisLine) {
                    Text(L10n.tr(lang, zh: "全部 \(line.speakerLineCount) 段", en: "All \(line.speakerLineCount) lines")).tag(false)
                    Text(L10n.tr(lang, zh: "只改这一段", en: "Only this line")).tag(true)
                }
                .pickerStyle(.segmented)
                .padding(.vertical, 2)
            }
            if canLearn {
                if let check, !check.can {
                    SettingsHint(
                        L10n.tr(lang, zh: "不能记住这个声音：\(check.message)", en: "This voice cannot be remembered: \(check.message)"),
                        palette
                    )
                } else {
                    Toggle(isOn: $learn) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.tr(lang, zh: "记住或强化这个声音，以后认得更准", en: "Remember or refine this voice for better accuracy")).font(.subheadline)
                            if check == nil {
                                SettingsHint(L10n.tr(lang, zh: "正在检查够不够清楚…", en: "Checking whether it is clear enough…"), palette)
                            }
                        }
                    }
                    .tint(palette.accentStrong)
                    .disabled(check == nil)
                    if learn {
                        Toggle(isOn: $canAsk) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.tr(lang, zh: "允许这个人提问", en: "Let this person ask questions")).font(.subheadline)
                                SettingsHint(L10n.tr(lang, zh: "能用说话操作你的电脑，声纹也可能认错", en: "They can control your computer by voice, and voices can be mistaken"), palette)
                            }
                        }
                        .tint(palette.accentStrong)
                    }
                }
            }
        }
        .task {
            if let loaded: VoicePeopleOverviewResponse = try? await sdkCall({
                store.sdk.fetchVoicePeople(token: store.token, onSuccess: $0, onError: $1)
            }) {
                voices = loaded
                if loaded.available {
                    do {
                        let answer: SpeakerCheckResponse = try await sdkCall {
                            store.sdk.checkRecordingSpeaker(
                                token: store.token,
                                recordingId: recordingId,
                                name: line.speaker,
                                onSuccess: $0,
                                onError: $1
                            )
                        }
                        check = answer
                        learn = answer.can
                    } catch let failure {
                        check = SpeakerCheckResponse(can: false, message: failure.localizedDescription)
                    }
                }
            }
        }
    }
}
