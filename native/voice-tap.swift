// voice-tap.swift — Zero-sudo FaceTime Audio inbound capture using macOS ScreenCaptureKit.
// Captures audio from FaceTime at 16 kHz mono 16-bit PCM, emits `speech_start` immediately
// for instant barge-in, detects end-of-utterance via fast RMS VAD (default 450 ms silence),
// and writes each completed utterance WAV path as a JSON line to stdout.
import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit

struct UtteranceEvent: Encodable {
    let event: String
    let path: String?
    let durationMs: Int?
    let rms: Float?
    let detail: String?
}

func emit(_ ev: UtteranceEvent) {
    if let data = try? JSONEncoder().encode(ev), let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
}

func writeWav16kMono(samples: [Int16], to path: String) throws {
    let sampleRate: UInt32 = 16_000
    let numChannels: UInt16 = 1
    let bitsPerSample: UInt16 = 16
    let byteRate: UInt32 = sampleRate * UInt32(numChannels) * UInt32(bitsPerSample / 8)
    let blockAlign: UInt16 = numChannels * (bitsPerSample / 8)
    let dataSize: UInt32 = UInt32(samples.count * 2)
    let chunkSize: UInt32 = 36 + dataSize

    var data = Data(capacity: Int(44 + dataSize))
    data.append("RIFF".data(using: .ascii)!)
    withUnsafeBytes(of: chunkSize.littleEndian) { data.append(contentsOf: $0) }
    data.append("WAVEfmt ".data(using: .ascii)!)
    let subchunk1: UInt32 = 16
    withUnsafeBytes(of: subchunk1.littleEndian) { data.append(contentsOf: $0) }
    let audioFormat: UInt16 = 1
    withUnsafeBytes(of: audioFormat.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: numChannels.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: sampleRate.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: byteRate.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: blockAlign.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: bitsPerSample.littleEndian) { data.append(contentsOf: $0) }
    data.append("data".data(using: .ascii)!)
    withUnsafeBytes(of: dataSize.littleEndian) { data.append(contentsOf: $0) }
    samples.withUnsafeBufferPointer { buf in
        data.append(
            UnsafeBufferPointer(
                start: UnsafeRawPointer(buf.baseAddress!).assumingMemoryBound(to: UInt8.self),
                count: samples.count * 2
            )
        )
    }
    try data.write(to: URL(fileURLWithPath: path))
}

final class AudioTapOutput: NSObject, SCStreamOutput {
    private let outDir: String
    private let rmsThreshold: Float
    private let silenceMs: Double
    private let minSpeechMs: Int
    private var buffer: [Int16] = []
    private var speaking = false
    private var lastVoiceAt = Date.distantPast
    private var uttIndex = 0

    init(outDir: String, rmsThreshold: Float, silenceMs: Double, minSpeechMs: Int = 250) {
        self.outDir = outDir
        self.rmsThreshold = rmsThreshold
        self.silenceMs = silenceMs
        self.minSpeechMs = minSpeechMs
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid else { return }
        guard let block = CMSampleBufferGetDataBuffer(sampleBuffer) else { return }
        let length = CMBlockBufferGetDataLength(block)
        guard length > 0 else { return }

        var raw = Data(count: length)
        raw.withUnsafeMutableBytes { ptr in
            if let base = ptr.baseAddress {
                CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: base)
            }
        }

        let floatCount = length / MemoryLayout<Float>.size
        guard floatCount > 0 else { return }
        var sumSq: Float = 0
        var chunk = [Int16](repeating: 0, count: floatCount)
        raw.withUnsafeBytes { ptr in
            let floats = ptr.bindMemory(to: Float.self)
            for i in 0..<floatCount {
                let f = max(-1.0, min(1.0, floats[i]))
                sumSq += f * f
                chunk[i] = Int16(f * 32767.0)
            }
        }
        let rms = sqrt(sumSq / Float(floatCount))
        let now = Date()

        if rms >= rmsThreshold {
            if !speaking {
                speaking = true
                emit(UtteranceEvent(event: "speech_start", path: nil, durationMs: nil, rms: rms, detail: nil))
            }
            lastVoiceAt = now
            buffer.append(contentsOf: chunk)
        } else if speaking {
            buffer.append(contentsOf: chunk)
            if now.timeIntervalSince(lastVoiceAt) * 1000.0 >= silenceMs {
                let durMs = Int(Double(buffer.count) / 16.0)
                if durMs >= minSpeechMs {
                    uttIndex += 1
                    let path = "\(outDir)/utt-\(Int(now.timeIntervalSince1970))-\(uttIndex).wav"
                    do {
                        try writeWav16kMono(samples: buffer, to: path)
                        emit(UtteranceEvent(event: "utterance", path: path, durationMs: durMs, rms: rms, detail: nil))
                    } catch {
                        emit(UtteranceEvent(event: "error", path: nil, durationMs: nil, rms: nil, detail: error.localizedDescription))
                    }
                }
                buffer.removeAll(keepingCapacity: true)
                speaking = false
            }
        }
    }
}

let env = ProcessInfo.processInfo.environment
let outDir = env["BLUE_TAP_DIR"] ?? "/tmp/blue-tap"
let rmsThreshold = Float(env["BLUE_VAD_RMS"] ?? "0.012") ?? 0.012
let silenceMs = Double(env["BLUE_VAD_SILENCE_MS"] ?? "450") ?? 450
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

var keepStream: SCStream?
var keepTap: AudioTapOutput?

Task {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let display = content.displays.first else {
            emit(UtteranceEvent(event: "error", path: nil, durationMs: nil, rms: nil, detail: "no display found"))
            exit(1)
        }
        // FaceTime call audio on macOS is rendered by avconferenced (not FaceTime.app PID),
        // so capture full display audio excluding our own blue-audio-play process.
        let excluded = content.applications.filter {
            $0.applicationName.lowercased().contains("blue-audio-play")
        }
        let filter = SCContentFilter(display: display, excludingApplications: excluded, exceptingWindows: [])

        let cfg = SCStreamConfiguration()
        cfg.capturesAudio = true
        cfg.excludesCurrentProcessAudio = true
        cfg.sampleRate = 16_000
        cfg.channelCount = 1
        cfg.width = 2
        cfg.height = 2
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)

        let tap = AudioTapOutput(outDir: outDir, rmsThreshold: rmsThreshold, silenceMs: silenceMs)
        let stream = SCStream(filter: filter, configuration: cfg, delegate: nil)
        try stream.addStreamOutput(tap, type: .audio, sampleHandlerQueue: DispatchQueue(label: "blue.voice.tap"))
        try await stream.startCapture()
        keepTap = tap
        keepStream = stream
        emit(UtteranceEvent(
            event: "tap_started",
            path: outDir,
            durationMs: Int(silenceMs),
            rms: rmsThreshold,
            detail: "system_audio_avconferenced"
        ))
    } catch {
        emit(UtteranceEvent(event: "error", path: nil, durationMs: nil, rms: nil, detail: error.localizedDescription))
        exit(1)
    }
}

dispatchMain()
