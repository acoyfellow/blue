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
           bid.hasPrefix("com.google.Chrome") {
            out.append(p)
        }
    }
    return out.sorted()
}

final class ChromeRouter {
    let queue = DispatchQueue(label: "dev.acoyfellow.blue.chromerouter")
    var currentProcs: [AudioObjectID] = []
    var tapID: AudioObjectID = kAudioObjectUnknown
    var aggID: AudioDeviceID = kAudioObjectUnknown
    var ioProcID: AudioDeviceIOProcID?
    var buffersCount = 0
    var peakRms: Float = 0

    func tearDown() {
        if let proc = ioProcID, aggID != kAudioObjectUnknown {
            AudioDeviceStop(aggID, proc)
            AudioDeviceDestroyIOProcID(aggID, proc)
            ioProcID = nil
        }
        if aggID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(aggID)
            aggID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = kAudioObjectUnknown
        }
    }

    func sync(force: Bool = false) {
        let procs = findChromeProcessObjects()
        if !force && procs == currentProcs && aggID != kAudioObjectUnknown { return }
        tearDown()
        currentProcs = procs
        guard !procs.isEmpty else {
            print("{\"event\":\"router_waiting\",\"reason\":\"no_chrome_procs\"}")
            fflush(stdout)
            return
        }
        guard let blueOutUid = findDeviceUID(named: "Blue Out") else {
            fputs("{\"event\":\"router_error\",\"error\":\"Blue Out not found\"}\n", stderr)
            return
        }

        let tapDesc = CATapDescription(stereoMixdownOfProcesses: procs)
        tapDesc.uuid = UUID()
        tapDesc.muteBehavior = .mutedWhenTapped
        tapDesc.isPrivate = true

        var newTapID: AudioObjectID = kAudioObjectUnknown
        let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &newTapID)
        guard tapStatus == noErr else {
            fputs("{\"event\":\"router_error\",\"error\":\"AudioHardwareCreateProcessTap\",\"status\":\(tapStatus)}\n", stderr)
            return
        }
        tapID = newTapID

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

        var newAggID: AudioDeviceID = kAudioObjectUnknown
        let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &newAggID)
        guard aggStatus == noErr else {
            fputs("{\"event\":\"router_error\",\"error\":\"AudioHardwareCreateAggregateDevice\",\"status\":\(aggStatus)}\n", stderr)
            tearDown()
            return
        }
        aggID = newAggID

        // Request low-latency 256-frame (~5.3ms @ 48kHz) buffer size
        var frames: UInt32 = 256
        var bufAddr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyBufferFrameSize,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectSetPropertyData(aggID, &bufAddr, 0, nil, UInt32(MemoryLayout<UInt32>.size), &frames)

        let procCount = procs.count
        var newIOProc: AudioDeviceIOProcID?
        let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&newIOProc, aggID, nil) { [weak self] _, inInputData, _, outOutputData, _ in
            guard let self = self else { return }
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
                if rms > self.peakRms { self.peakRms = rms }
            }
            self.buffersCount += 1
            if self.buffersCount % 400 == 0 {
                print("{\"event\":\"router_telemetry\",\"buffers\":\(self.buffersCount),\"peakRms\":\(self.peakRms),\"chromeProcs\":\(procCount),\"bufferFrames\":\(frames),\"target\":\"Blue Out\"}")
                fflush(stdout)
                self.peakRms = 0
            }
        }
        guard ioStatus == noErr, let proc = newIOProc else {
            fputs("{\"event\":\"router_error\",\"error\":\"AudioDeviceCreateIOProcIDWithBlock\",\"status\":\(ioStatus)}\n", stderr)
            tearDown()
            return
        }
        ioProcID = proc

        let startStatus = AudioDeviceStart(aggID, proc)
        guard startStatus == noErr else {
            fputs("{\"event\":\"router_error\",\"error\":\"AudioDeviceStart\",\"status\":\(startStatus)}\n", stderr)
            tearDown()
            return
        }

        print("{\"event\":\"router_started\",\"chromeProcs\":\(procs),\"bufferFrames\":\(frames),\"mutedFromDefault\":true,\"target\":\"Blue Out\"}")
        fflush(stdout)
    }

    func startWatching() {
        queue.async { self.sync(force: true) }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyProcessObjectList,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, queue) { [weak self] _, _ in
            self?.sync(force: false)
        }
    }
}

let router = ChromeRouter()
router.startWatching()
dispatchMain()
