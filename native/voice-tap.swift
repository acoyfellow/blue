// voice-tap.swift — Zero-sudo FaceTime Audio inbound capture using macOS ScreenCaptureKit.
// Captures audio from FaceTime / avconferenced at 16 kHz mono 16-bit PCM, detects speech
// utterances via simple RMS VAD, and writes each completed utterance as a WAV file path
// JSON line to stdout so any STT/LLM/TTS voice bridge can consume it.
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

    var data = Data()
    data.append("RIFF".data(using: .ascii)!)
    withUnsafeBytes(of: chunkSize.littleEndian) { data.append(contentsOf: $0) }
    data.append("WAVEfmt ".data(using: .ascii)!)
    var subchunk1: UInt32 = 16
    withUnsafeBytes(of: subchunk1.littleEndian) { data.append(contentsOf: $0) }
    var audioFormat: UInt16 = 1
    withUnsafeBytes(of: audioFormat.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: numChannels.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: sampleRate.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: byteRate.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: blockAlign.littleEndian) { data.append(contentsOf: $0) }
    withUnsafeBytes(of: bitsPerSample.littleEndian) { data.append(contentsOf: $0) }
    data.append("data".data(using: .ascii)!)
    withUnsafeBytes(of: dataSize.littleEndian) { data.append(contentsOf: $0) }
    samples.withUnsafeBufferPointer { buf in
        data.append(UnsafeBufferPointer(start: UnsafeRawPointer(buf.baseAddress!).assumingMemoryBound(to: UInt8.self), count: samples.count * 2))
    }
    try data.write(to: URL(fileURLWithPath: path))
}

final class AudioTapOutput: NSObject, SCStreamOutput {
    private let outDir: String
    private let rmsThreshold: Float
    private let silenceMs: Double
    private var buffer: [Int16] = []
    private var speaking = false
    private var lastVoiceAt = Date.distantPast
    private var uttIndex = 0

    init(outDir: String, rmsThreshold: Float = 0.012, silenceMs: Double = 900) {
        self.outDir = outDir
        self.rmsThreshold = rmsThreshold
        self.silenceMs = silenceMs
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

        // ScreenCaptureKit delivers 32-bit float PCM at configured 16 kHz mono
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
            speaking = true
            lastVoiceAt = now
            buffer.append(contentsOf: chunk)
        } else if speaking {
            buffer.append(contentsOf: chunk)
            if now.timeIntervalSince(lastVoiceAt) * 1000.0 >= silenceMs {
                let durMs = Int(Double(buffer.count) / 16.0)
                if durMs >= 350 {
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

let outDir = ProcessInfo.processInfo.environment["BLUE_TAP_DIR"] ?? "/tmp/blue-tap"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

let sem = DispatchSemaphore(value: 0)
Task {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let display = content.displays.first else {
            emit(UtteranceEvent(event: "error", path: nil, durationMs: nil, rms: nil, detail: "no display found"))
            exit(1)
        }
        let ftApps = content.applications.filter {
            $0.bundleIdentifier == "com.apple.FaceTime" || $0.applicationName.lowercased().contains("facetime")
        }
        let filter: SCContentFilter
        if !ftApps.isEmpty {
            filter = SCContentFilter(display: display, including: ftApps, exceptingWindows: [])
        } else {
            filter = SCContentFilter(display: display, excludingWindows: [])
        }

        let cfg = SCStreamConfiguration()
        cfg.capturesAudio = true
        cfg.excludesCurrentProcessAudio = true
        cfg.sampleRate = 16_000
        cfg.channelCount = 1
        cfg.width = 2
        cfg.height = 2
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)

        let tap = AudioTapOutput(outDir: outDir)
        let stream = SCStream(filter: filter, configuration: cfg, delegate: nil)
        try stream.addStreamOutput(tap, type: .audio, sampleHandlerQueue: DispatchQueue(label: "blue.voice.tap"))
        try await stream.startCapture()
        emit(UtteranceEvent(
            event: "tap_started",
            path: outDir,
            durationMs: nil,
            rms: nil,
            detail: ftApps.isEmpty ? "system_audio" : "facetime_app"
        ))
        // Keep alive until SIGINT/SIGTERM
        await withCheckedContinuation { (_: CheckedContinuation<Void, Never>) in }
    } catch {
        emit(UtteranceEvent(event: "error", path: nil, durationMs: nil, rms: nil, detail: error.localizedDescription))
        sem.signal()
        exit(1)
    }
}
sem.wait()
