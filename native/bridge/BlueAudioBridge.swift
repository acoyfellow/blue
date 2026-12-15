// BlueAudioBridge.swift — TCC-compliant macOS .app audio bridge for Blue.
//
// Reads 16 kHz mono Int16 PCM from "Blue Tap" (1-way input paired with "Blue Ear")
// and streams raw binary PCM continuously over a persistent WebSocket directly to
// my-ax's voice-think-agent (wss://my.ax.cloudflare.dev/agents/voice-think-agent/<sessionId>)
// authenticated via `cloudflared access token`, OR to a custom BLUE_VOICE_WS_URL.
//
// Receives binary audio (MP3/WAV) back on the same WebSocket and plays it directly
// to "Blue Out" (1-way output paired with "Blue Mic") via CoreAudio UID, with:
//   - Strict single-session exclusivity (PID lockfile /tmp/blue-audio-bridge.pid)
//   - Blue Voice Pro fillers (plays pre-cached subtle filler clip if thinking >650ms,
//     instantly cancelled the millisecond real rx_audio arrives)
//   - Automatic fresh `cloudflared access token` refresh on every reconnect
//   - Zero Chrome tabs
import AVFoundation
import CoreAudio
import Foundation

func allAudioDevices() -> [AudioDeviceID] {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDevices,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var size: UInt32 = 0
    AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size)
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids)
    return ids
}

func deviceString(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String? {
    var addr = AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var cf: Unmanaged<CFString>? = nil
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &cf) == noErr, let val = cf else { return nil }
    return val.takeRetainedValue() as String
}

func emitJson(_ dict: [String: Any], auditPath: String? = nil) {
    var obj = dict
    obj["ts"] = ISO8601DateFormatter().string(from: Date())
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
        if let path = auditPath {
            let url = URL(fileURLWithPath: path)
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            if let fh = try? FileHandle(forWritingTo: url) {
                fh.seekToEndOfFile()
                fh.write((line + "\n").data(using: .utf8)!)
                try? fh.close()
            } else {
                try? (line + "\n").write(to: url, atomically: true, encoding: .utf8)
            }
        }
    }
}

func fetchCloudflaredToken(appUrl: String) -> String {
    let candidates = ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared"]
    guard let bin = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { return "" }
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: bin)
    proc.arguments = ["access", "token", "-app=\(appUrl)"]
    let pipe = Pipe()
    proc.standardOutput = pipe
    proc.standardError = Pipe()
    try? proc.run()
    proc.waitUntilExit()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    return String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
}

func loadFillerClips(dir: String) -> [Data] {
    guard let items = try? FileManager.default.contentsOfDirectory(atPath: dir) else { return [] }
    let allowed = Set(["wav", "mp3", "aiff", "m4a"])
    return items.sorted().compactMap { name in
        let ext = URL(fileURLWithPath: name).pathExtension.lowercased()
        guard allowed.contains(ext) else { return nil }
        return try? Data(contentsOf: URL(fileURLWithPath: dir).appendingPathComponent(name))
    }
}

// Strict single-session exclusivity: terminate any prior BlueAudioBridge cleanly
let pidFile = "/tmp/blue-audio-bridge.pid"
if let prev = try? String(contentsOfFile: pidFile, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
   let prevPid = Int32(prev), prevPid > 1, prevPid != getpid() {
    kill(prevPid, SIGTERM)
    usleep(200_000)
}
try? "\(getpid())\n".write(toFile: pidFile, atomically: true, encoding: .utf8)

final class BluePlayer: NSObject, AVAudioPlayerDelegate {
    private let outUid: String
    private var player: AVAudioPlayer?
    private var queue: [Data] = []
    private var isPlayingFiller = false
    private let lock = NSLock()
    private var muteUntil: Date = .distantPast
    private var fillerWork: DispatchWorkItem?
    private let fillers: [Data]
    private var fillerIdx = 0

    init(outUid: String, fillers: [Data]) {
        self.outUid = outUid
        self.fillers = fillers
    }

    var isMutedUpstream: Bool {
        lock.lock()
        defer { lock.unlock() }
        if let p = player, p.isPlaying { return true }
        if !queue.isEmpty { return true }
        return Date() < muteUntil
    }

    func scheduleFiller(delayMs: Int = 650) {
        guard !fillers.isEmpty else { return }
        lock.lock()
        fillerWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            self?.playNextFillerIfIdle()
        }
        fillerWork = work
        lock.unlock()
        DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: work)
    }

    func cancelPendingFiller() {
        lock.lock()
        fillerWork?.cancel()
        fillerWork = nil
        lock.unlock()
    }

    private func playNextFillerIfIdle() {
        lock.lock()
        defer { lock.unlock() }
        if let p = player, p.isPlaying { return }
        if !queue.isEmpty || fillers.isEmpty { return }
        let clip = fillers[fillerIdx % fillers.count]
        fillerIdx += 1
        do {
            let p = try AVAudioPlayer(data: clip)
            p.currentDevice = outUid
            p.volume = 0.55
            p.delegate = self
            p.prepareToPlay()
            p.play()
            player = p
            isPlayingFiller = true
            muteUntil = Date().addingTimeInterval(p.duration + 0.15)
            emitJson(["event": "filler_played", "bytes": clip.count])
        } catch {
            isPlayingFiller = false
        }
    }

    func enqueue(data: Data) {
        lock.lock()
        defer { lock.unlock() }
        fillerWork?.cancel()
        fillerWork = nil
        // Instantly cancel any active filler clip the millisecond real TTS arrives
        if isPlayingFiller {
            player?.stop()
            player = nil
            isPlayingFiller = false
        }
        if let p = player, p.isPlaying {
            queue.append(data)
            return
        }
        startLocked(data: data)
    }

    private func startLocked(data: Data) {
        do {
            let p = try AVAudioPlayer(data: data)
            p.currentDevice = outUid
            p.volume = 1.0
            p.delegate = self
            p.prepareToPlay()
            p.play()
            player = p
            isPlayingFiller = false
            muteUntil = Date().addingTimeInterval(p.duration + 0.35)
        } catch {
            emitJson(["event": "play_error", "error": error.localizedDescription])
            player = nil
            if !queue.isEmpty {
                let next = queue.removeFirst()
                startLocked(data: next)
            }
        }
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        lock.lock()
        defer { lock.unlock() }
        self.player = nil
        self.isPlayingFiller = false
        if !queue.isEmpty {
            let next = queue.removeFirst()
            startLocked(data: next)
        } else {
            muteUntil = Date().addingTimeInterval(0.35)
        }
    }

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        fillerWork?.cancel()
        fillerWork = nil
        queue.removeAll()
        player?.stop()
        player = nil
        isPlayingFiller = false
        muteUntil = .distantPast
    }
}

let env = ProcessInfo.processInfo.environment
let sessionId = env["BLUE_SESSION_ID"] ?? "sess_live_ws"
let myaxHost = env["BLUE_MYAX_HOST"] ?? "my.ax.cloudflare.dev"
let explicitWs = env["BLUE_VOICE_WS_URL"]
let isMyAxMode = (explicitWs == nil) || (explicitWs?.contains("/agents/voice-think-agent/") == true)
let token = env["BLUE_VOICE_TOKEN"] ?? ""
let inName = env["BLUE_TAP_DEVICE"] ?? "Blue Tap"
let outName = env["BLUE_OUT_DEVICE"] ?? "Blue Out"
let auditPath = env["BLUE_VOICE_AUDIT"]
let fillersDir = env["BLUE_FILLERS_DIR"] ?? (NSHomeDirectory() + "/.config/blue/fillers")

guard let inDev = allAudioDevices().first(where: { deviceString($0, kAudioObjectPropertyName) == inName }) else {
    emitJson(["event": "error", "detail": "input device not found: \(inName)"])
    exit(1)
}
guard let outDev = allAudioDevices().first(where: { deviceString($0, kAudioObjectPropertyName) == outName }),
      let outUid = deviceString(outDev, kAudioDevicePropertyDeviceUID) else {
    emitJson(["event": "error", "detail": "output device not found: \(outName)"])
    exit(1)
}

let fillerClips = loadFillerClips(dir: fillersDir)
let bluePlayer = BluePlayer(outUid: outUid, fillers: fillerClips)
let urlSession = URLSession(configuration: .default)
let stateLock = NSLock()
var latestInterimText = ""
var lastEndOfSpeechAt: Date? = nil
var turnSeq = 0

func computeEndpointDelaySec(_ interim: String) -> TimeInterval {
    let trimmed = interim.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return 0.70 }
    let lower = trimmed.lowercased()
    let continuations = ["and", "but", "so", "um", "uh", "umm", "uhh", "like", "or", "because", "well", "if", "when", "that", "to", "for", "with", "about"]
    let words = lower.split(whereSeparator: { $0.isWhitespace || $0 == "," })
    if let last = words.last, continuations.contains(String(last)) {
        return 1.60
    }
    if (trimmed.hasSuffix("?") || trimmed.hasSuffix(".") || trimmed.hasSuffix("!")) && words.count >= 2 {
        return 0.35
    }
    return 0.70
}

let wsLock = NSLock()
var currentWs: URLSessionWebSocketTask?

func sendJSON(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj),
          let str = String(data: data, encoding: .utf8) else { return }
    wsLock.lock()
    let ws = currentWs
    wsLock.unlock()
    ws?.send(.string(str)) { _ in }
}

func connectWs() {
    let urlStr: String
    if let explicit = explicitWs, !explicit.isEmpty {
        urlStr = explicit
    } else {
        urlStr = "wss://\(myaxHost)/agents/voice-think-agent/\(sessionId)?_pk=\(UUID().uuidString.lowercased())"
    }
    var req = URLRequest(url: URL(string: urlStr)!)
    req.setValue(sessionId, forHTTPHeaderField: "x-blue-session-id")
    if isMyAxMode {
        // Always fetch fresh cloudflared access token on connect/reconnect so JWT expiry never drops the line
        let cfTok = env["BLUE_CF_ACCESS_TOKEN"] ?? fetchCloudflaredToken(appUrl: "https://\(myaxHost)")
        if !cfTok.isEmpty {
            req.setValue(cfTok, forHTTPHeaderField: "cf-access-token")
        }
        req.setValue("https://\(myaxHost)", forHTTPHeaderField: "Origin")
    } else if !token.isEmpty {
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }

    let task = urlSession.webSocketTask(with: req)
    wsLock.lock()
    currentWs = task
    wsLock.unlock()
    task.resume()
    if isMyAxMode {
        sendJSON(["type": "hello", "protocol_version": 1])
        sendJSON(["type": "start_call"])
    }
    receiveLoop(task)
}

func receiveLoop(_ task: URLSessionWebSocketTask) {
    task.receive { result in
        switch result {
        case .success(let msg):
            switch msg {
            case .data(let audioData):
                stateLock.lock()
                var ttfaMs: Int? = nil
                if let eos = lastEndOfSpeechAt {
                    ttfaMs = Int(Date().timeIntervalSince(eos) * 1000)
                    lastEndOfSpeechAt = nil
                }
                let tSeq = turnSeq
                stateLock.unlock()
                var rxLog: [String: Any] = ["event": "rx_audio", "bytes": audioData.count, "sessionId": sessionId, "turn": tSeq]
                if let ms = ttfaMs { rxLog["ttfaMs"] = ms }
                emitJson(rxLog, auditPath: ttfaMs != nil ? auditPath : nil)
                bluePlayer.enqueue(data: audioData)
            case .string(let text):
                if let d = text.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
                    let typ = obj["type"] as? String ?? ""
                    if typ == "transcript_interim", let txt = obj["text"] as? String {
                        stateLock.lock()
                        latestInterimText = txt
                        stateLock.unlock()
                    } else if typ == "barge_in" || typ == "interrupt" {
                        bluePlayer.stop()
                    } else if typ == "status", let st = obj["status"] as? String {
                        if st == "thinking" {
                            bluePlayer.scheduleFiller(delayMs: 650)
                        } else if st == "listening" || st == "idle" {
                            bluePlayer.cancelPendingFiller()
                        }
                    }
                    if typ != "cf_agent_mcp_servers" && typ != "cf_agent_state" {
                        emitJson(obj, auditPath: (typ == "voice_turn" || typ == "transcript_end") ? auditPath : nil)
                    }
                }
            @unknown default:
                break
            }
            receiveLoop(task)
        case .failure(let err):
            bluePlayer.cancelPendingFiller()
            emitJson(["event": "ws_reconnecting", "detail": err.localizedDescription])
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) {
                connectWs()
            }
        }
    }
}

signal(SIGTERM, SIG_IGN)
let termSrc = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termSrc.setEventHandler {
    if isMyAxMode { sendJSON(["type": "end_call"]) }
    wsLock.lock()
    currentWs?.cancel(with: .normalClosure, reason: nil)
    wsLock.unlock()
    usleep(100_000)
    exit(0)
}
termSrc.resume()

connectWs()

let engine = AVAudioEngine()
let input = engine.inputNode
var inId = inDev
let setSt = AudioUnitSetProperty(
    input.audioUnit!,
    kAudioOutputUnitProperty_CurrentDevice,
    kAudioUnitScope_Global,
    0,
    &inId,
    UInt32(MemoryLayout<AudioDeviceID>.size)
)
if setSt != noErr {
    emitJson(["event": "error", "detail": "AudioUnitSetProperty failed: \(setSt)"])
    exit(1)
}

let hwFormat = input.inputFormat(forBus: 0)
let targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
guard let converter = AVAudioConverter(from: hwFormat, to: targetFormat) else {
    emitJson(["event": "error", "detail": "converter init failed"])
    exit(1)
}

var maxRmsSeen: Float = 0
var chunkCount = 0
var isSpeaking = false
var lastSpeechAt = Date.distantPast

input.installTap(onBus: 0, bufferSize: 2048, format: hwFormat) { pcm, _ in
    let ratio = 16_000.0 / hwFormat.sampleRate
    let outCap = AVAudioFrameCount(Double(pcm.frameLength) * ratio + 64)
    guard let outBuf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCap) else { return }
    var consumed = false
    var err: NSError?
    converter.convert(to: outBuf, error: &err) { _, outStatus in
        if consumed {
            outStatus.pointee = .noDataNow
            return nil
        }
        consumed = true
        outStatus.pointee = .haveData
        return pcm
    }
    guard err == nil, outBuf.frameLength > 0, let int16Ptr = outBuf.int16ChannelData?[0] else { return }
    let n = Int(outBuf.frameLength)
    var sumSq: Float = 0
    for i in 0..<n {
        let boosted = max(-32767.0, min(32767.0, Float(int16Ptr[i]) * 2.5))
        int16Ptr[i] = Int16(boosted)
        let f = boosted / 32768.0
        sumSq += f * f
    }
    let rms = sqrt(sumSq / Float(n))
    if rms > maxRmsSeen { maxRmsSeen = rms }
    chunkCount += 1
    if chunkCount % 100 == 0 {
        emitJson(["event": "telemetry", "chunks": chunkCount, "maxRms": maxRmsSeen, "inDevice": inName, "outDevice": outName, "sessionId": sessionId, "fillers": fillerClips.count])
    }

    let muted = bluePlayer.isMutedUpstream
    if isMyAxMode && !muted {
        let now = Date()
        if rms > 0.015 {
            lastSpeechAt = now
            if !isSpeaking {
                isSpeaking = true
                sendJSON(["type": "start_of_speech"])
            }
        } else if isSpeaking {
            stateLock.lock()
            let delaySec = computeEndpointDelaySec(latestInterimText)
            stateLock.unlock()
            if now.timeIntervalSince(lastSpeechAt) > delaySec {
                isSpeaking = false
                stateLock.lock()
                lastEndOfSpeechAt = now
                turnSeq += 1
                let usedInterim = latestInterimText
                latestInterimText = ""
                stateLock.unlock()
                emitJson(["event": "semantic_eos", "delayMs": Int(delaySec * 1000), "interim": usedInterim])
                sendJSON(["type": "end_of_speech"])
            }
        }
    }

    let bytes = muted ? Data(count: n * 2) : Data(bytes: int16Ptr, count: n * 2)
    wsLock.lock()
    let activeWs = currentWs
    wsLock.unlock()
    activeWs?.send(.data(bytes)) { _ in }
}

do {
    try engine.start()
    emitJson(["event": "bridge_started", "mode": isMyAxMode ? "myax_direct_ws" : "custom_ws", "sessionId": sessionId, "inDevice": inName, "outDevice": outName, "fillers": fillerClips.count])
} catch {
    emitJson(["event": "error", "detail": "engine.start failed: \(error.localizedDescription)"])
    exit(1)
}

dispatchMain()
