// BlueAudioBridge.swift — TCC-compliant macOS .app audio bridge for Blue.
//
// Reads 16 kHz mono Int16 PCM from "Blue Tap" (1-way input paired with "Blue Ear")
// and streams raw binary PCM continuously over a persistent WebSocket to
// wss://blue-voice.customer0.dev/ws.
//
// Receives binary audio (MP3/WAV) back on the same WebSocket and plays it directly
// to "Blue Out" (1-way output paired with "Blue Mic") via CoreAudio UID, with instant
// barge-in on {"type":"barge_in"} and non-zero RMS verification telemetry.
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

final class BluePlayer: NSObject, AVAudioPlayerDelegate {
    private let outUid: String
    private var player: AVAudioPlayer?
    private let lock = NSLock()

    init(outUid: String) {
        self.outUid = outUid
    }

    private var muteUntil: Date = .distantPast

    var isMutedUpstream: Bool {
        lock.lock()
        defer { lock.unlock() }
        if let p = player, p.isPlaying { return true }
        return Date() < muteUntil
    }

    func play(data: Data) {
        lock.lock()
        defer { lock.unlock() }
        player?.stop()
        do {
            let p = try AVAudioPlayer(data: data)
            p.currentDevice = outUid
            p.delegate = self
            p.prepareToPlay()
            p.play()
            player = p
            muteUntil = Date().addingTimeInterval(p.duration + 0.35)
        } catch {
            emitJson(["event": "play_error", "error": error.localizedDescription])
        }
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        lock.lock()
        muteUntil = Date().addingTimeInterval(0.35)
        lock.unlock()
    }

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        player?.stop()
        player = nil
        muteUntil = .distantPast
    }
}

let env = ProcessInfo.processInfo.environment
let wsUrlStr = env["BLUE_VOICE_WS_URL"] ?? "wss://blue-voice.customer0.dev/ws"
let token = env["BLUE_VOICE_TOKEN"] ?? ""
let inName = env["BLUE_TAP_DEVICE"] ?? "Blue Tap"
let outName = env["BLUE_OUT_DEVICE"] ?? "Blue Out"
let auditPath = env["BLUE_VOICE_AUDIT"]
let sessionId = env["BLUE_SESSION_ID"] ?? "sess_live_ws"

guard let inDev = allAudioDevices().first(where: { deviceString($0, kAudioObjectPropertyName) == inName }) else {
    emitJson(["event": "error", "detail": "input device not found: \(inName)"])
    exit(1)
}
guard let outDev = allAudioDevices().first(where: { deviceString($0, kAudioObjectPropertyName) == outName }),
      let outUid = deviceString(outDev, kAudioDevicePropertyDeviceUID) else {
    emitJson(["event": "error", "detail": "output device not found: \(outName)"])
    exit(1)
}

let bluePlayer = BluePlayer(outUid: outUid)

let urlSession = URLSession(configuration: .default)
let wsLock = NSLock()
var currentWs: URLSessionWebSocketTask?

func connectWs() {
    var req = URLRequest(url: URL(string: wsUrlStr)!)
    if !token.isEmpty { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    req.setValue(sessionId, forHTTPHeaderField: "x-blue-session-id")
    let task = urlSession.webSocketTask(with: req)
    wsLock.lock()
    currentWs = task
    wsLock.unlock()
    task.resume()
    receiveLoop(task)
}

func receiveLoop(_ task: URLSessionWebSocketTask) {
    task.receive { result in
        switch result {
        case .success(let msg):
            switch msg {
            case .data(let audioData):
                bluePlayer.play(data: audioData)
            case .string(let text):
                if let d = text.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
                    if (obj["type"] as? String) == "barge_in" {
                        bluePlayer.stop()
                    }
                    emitJson(obj, auditPath: (obj["type"] as? String) == "voice_turn" ? auditPath : nil)
                }
            @unknown default:
                break
            }
            receiveLoop(task)
        case .failure(let err):
            emitJson(["event": "ws_reconnecting", "detail": err.localizedDescription])
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.35) {
                connectWs()
            }
        }
    }
}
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
        let boosted = max(-32767.0, min(32767.0, Float(int16Ptr[i]) * 3.0))
        int16Ptr[i] = Int16(boosted)
        let f = boosted / 32768.0
        sumSq += f * f
    }
    let rms = sqrt(sumSq / Float(n))
    if rms > maxRmsSeen { maxRmsSeen = rms }
    chunkCount += 1
    if chunkCount % 100 == 0 {
        emitJson(["event": "telemetry", "chunks": chunkCount, "maxRms": maxRmsSeen, "inDevice": inName, "outDevice": outName])
    }

    // Send silence upstream while Blue is speaking (+350ms tail) so phone speaker echo never loops back
    let bytes = bluePlayer.isMutedUpstream ? Data(count: n * 2) : Data(bytes: int16Ptr, count: n * 2)
    wsLock.lock()
    let activeWs = currentWs
    wsLock.unlock()
    activeWs?.send(.data(bytes)) { _ in }
}

do {
    try engine.start()
    emitJson(["event": "bridge_started", "inDevice": inName, "outDevice": outName, "ws": wsUrlStr, "sessionId": sessionId])
} catch {
    emitJson(["event": "error", "detail": error.localizedDescription])
    exit(1)
}

dispatchMain()
