// blue-audio-play.swift — Play any audio file (AIFF/WAV/MP3/M4A) directly to a CoreAudio device by name
// (e.g. "Blue Voice Loopback") without touching the Mac's speakers.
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
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &cf) == noErr, let val = cf else {
        return nil
    }
    return val.takeRetainedValue() as String
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: blue-audio-play <device-name> <audio-file>\n", stderr)
    exit(2)
}

let deviceName = args[1]
let filePath = args[2]

guard let dev = allAudioDevices().first(where: { deviceString($0, kAudioObjectPropertyName) == deviceName }),
      let uid = deviceString(dev, kAudioDevicePropertyDeviceUID) else {
    fputs("NO_DEVICE: \(deviceName)\n", stderr)
    exit(1)
}

do {
    let player = try AVAudioPlayer(contentsOf: URL(fileURLWithPath: filePath))
    player.currentDevice = uid
    guard player.prepareToPlay(), player.play() else {
        fputs("PLAY_FAILED\n", stderr)
        exit(1)
    }
    RunLoop.main.run(until: Date().addingTimeInterval(player.duration + 0.25))
} catch {
    fputs("ERROR: \(error.localizedDescription)\n", stderr)
    exit(1)
}
