import CoreAudio
import Foundation

func findDeviceUID(named target: String) -> String? {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDevices,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var sz: UInt32 = 0
    AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &sz)
    var ids = [AudioDeviceID](repeating: 0, count: Int(sz) / 4)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &sz, &ids)
    for d in ids {
        var nAddr = AudioObjectPropertyAddress(mSelector: kAudioObjectPropertyName, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var nRef: Unmanaged<CFString>? = nil
        var nSz = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(d, &nAddr, 0, nil, &nSz, &nRef) == noErr,
              let name = nRef?.takeRetainedValue() as String?, name == target else { continue }
        var uAddr = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyDeviceUID, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var uRef: Unmanaged<CFString>? = nil
        var uSz = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        if AudioObjectGetPropertyData(d, &uAddr, 0, nil, &uSz, &uRef) == noErr,
           let uid = uRef?.takeRetainedValue() as String? {
            return uid
        }
    }
    return nil
}

func findChromeProcessObjects() -> [AudioObjectID] {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var sz: UInt32 = 0
    AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &sz)
    var procs = [AudioObjectID](repeating: 0, count: Int(sz) / 4)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &sz, &procs)
    var out: [AudioObjectID] = []
    for p in procs {
        var bAddr = AudioObjectPropertyAddress(mSelector: kAudioProcessPropertyBundleID, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var bRef: Unmanaged<CFString>? = nil
        var bSz = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        if AudioObjectGetPropertyData(p, &bAddr, 0, nil, &bSz, &bRef) == noErr,
           let bid = bRef?.takeRetainedValue() as String?,
           bid.lowercased().contains("chrome") {
            out.append(p)
        }
    }
    return out
}

guard let blueOutUid = findDeviceUID(named: "Blue Out") else {
    fputs("ERR: Blue Out device not found\n", stderr); exit(1)
}
let chromeProcs = findChromeProcessObjects()
guard !chromeProcs.isEmpty else {
    fputs("ERR: no Chrome audio process objects found\n", stderr); exit(1)
}

let tapDesc = CATapDescription(stereoMixdownOfProcesses: chromeProcs)
tapDesc.uuid = UUID()
tapDesc.muteBehavior = .mutedWhenTapped
tapDesc.isPrivate = true

var tapID: AudioObjectID = kAudioObjectUnknown
let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &tapID)
guard tapStatus == noErr else {
    fputs("ERR: AudioHardwareCreateProcessTap failed status=\(tapStatus)\n", stderr); exit(1)
}

let aggUid = "dev.acoyfellow.blue.chromerouter.agg.\(UUID().uuidString)"
let aggDesc: [String: Any] = [
    kAudioAggregateDeviceNameKey: "BlueChromeRouterAggregate",
    kAudioAggregateDeviceUIDKey: aggUid,
    kAudioAggregateDeviceMainSubDeviceKey: blueOutUid,
    kAudioAggregateDeviceIsPrivateKey: true,
    kAudioAggregateDeviceIsStackedKey: false,
    kAudioAggregateDeviceTapAutoStartKey: true,
    kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: blueOutUid]],
    kAudioAggregateDeviceTapListKey: [[
        kAudioSubTapDriftCompensationKey: true,
        kAudioSubTapUIDKey: tapDesc.uuid.uuidString
    ]]
]

var aggID: AudioDeviceID = kAudioObjectUnknown
let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &aggID)
guard aggStatus == noErr else {
    fputs("ERR: AudioHardwareCreateAggregateDevice failed status=\(aggStatus)\n", stderr); exit(1)
}

var buffersCount = 0
var peakRms: Float = 0

var ioProcID: AudioDeviceIOProcID?
let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&ioProcID, aggID, nil) { _, inInputData, _, outOutputData, _ in
    let inList = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inInputData))
    let outList = UnsafeMutableAudioBufferListPointer(outOutputData)
    let count = min(inList.count, outList.count)
    var sumSq: Float = 0
    var nSamples = 0
    for i in 0..<count {
        let inBuf = inList[i]
        let outBuf = outList[i]
        let bytes = min(Int(inBuf.mDataByteSize), Int(outBuf.mDataByteSize))
        if let src = inBuf.mData, let dst = outBuf.mData, bytes > 0 {
            memcpy(dst, src, bytes)
            let fptr = src.assumingMemoryBound(to: Float.self)
            let n = bytes / MemoryLayout<Float>.size
            for j in 0..<n { sumSq += fptr[j] * fptr[j] }
            nSamples += n
        }
    }
    if nSamples > 0 {
        let rms = sqrt(sumSq / Float(nSamples))
        if rms > peakRms { peakRms = rms }
    }
    buffersCount += 1
    if buffersCount % 200 == 0 {
        print("{\"event\":\"router_telemetry\",\"buffers\":\(buffersCount),\"peakRms\":\(peakRms),\"chromeProcs\":\(chromeProcs.count),\"target\":\"Blue Out\"}")
        fflush(stdout)
        peakRms = 0
    }
}
guard ioStatus == noErr, let proc = ioProcID else {
    fputs("ERR: AudioDeviceCreateIOProcIDWithBlock failed status=\(ioStatus)\n", stderr); exit(1)
}

let startStatus = AudioDeviceStart(aggID, proc)
guard startStatus == noErr else {
    fputs("ERR: AudioDeviceStart failed status=\(startStatus)\n", stderr); exit(1)
}

print("{\"event\":\"router_started\",\"chromeProcs\":\(chromeProcs),\"mutedFromDefault\":true,\"target\":\"Blue Out\"}")
fflush(stdout)
dispatchMain()
