/*
 * BlueAudio — minimal, auditable CoreAudio AudioServerPlugIn loopback driver.
 * Exposes one 48 kHz 2-channel Float32 device ("Blue Voice Loopback") where
 * anything played to its output stream is looped into its microphone input.
 * Zero third-party code. MIT License (acoyfellow/blue).
 */
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <stdint.h>
#include <string.h>

enum {
    kObjectID_PlugIn        = kAudioObjectPlugInObject,
    kObjectID_Device        = 2,
    kObjectID_Stream_Input  = 3,
    kObjectID_Stream_Output = 4,
};

#define kSampleRate       48000.0
#define kNumChannels      2
#define kRingFrames       16384
#define kRingSamples      (kRingFrames * kNumChannels)

static pthread_mutex_t gStateLock = PTHREAD_MUTEX_INITIALIZER;
static UInt32          gRefCount = 0;
static UInt32          gIOUsers = 0;
static Float64         gHostTicksPerFrame = 0.0;
static UInt64          gAnchorHostTime = 0;
static Float32         gRing[kRingSamples];
static const AudioServerPlugInHostInterface* gHost = NULL;

static AudioStreamBasicDescription gStreamDesc = {
    .mSampleRate       = kSampleRate,
    .mFormatID         = kAudioFormatLinearPCM,
    .mFormatFlags      = kAudioFormatFlagIsFloat | kAudioFormatFlagsNativeEndian | kAudioFormatFlagIsPacked,
    .mBytesPerPacket   = sizeof(Float32) * kNumChannels,
    .mFramesPerPacket  = 1,
    .mBytesPerFrame    = sizeof(Float32) * kNumChannels,
    .mChannelsPerFrame = kNumChannels,
    .mBitsPerChannel   = 32,
};

static HRESULT BA_QueryInterface(void* drv, REFIID uuid, LPVOID* out) {
    CFUUIDRef req = CFUUIDCreateFromUUIDBytes(NULL, uuid);
    if (CFEqual(req, IUnknownUUID) || CFEqual(req, kAudioServerPlugInDriverInterfaceUUID)) {
        pthread_mutex_lock(&gStateLock);
        gRefCount++;
        pthread_mutex_unlock(&gStateLock);
        *out = drv;
        CFRelease(req);
        return S_OK;
    }
    CFRelease(req);
    *out = NULL;
    return E_NOINTERFACE;
}

static ULONG BA_AddRef(void* drv) {
    (void)drv;
    pthread_mutex_lock(&gStateLock);
    ULONG r = ++gRefCount;
    pthread_mutex_unlock(&gStateLock);
    return r;
}

static ULONG BA_Release(void* drv) {
    (void)drv;
    pthread_mutex_lock(&gStateLock);
    ULONG r = (gRefCount > 0) ? --gRefCount : 0;
    pthread_mutex_unlock(&gStateLock);
    return r;
}

static OSStatus BA_Initialize(AudioServerPlugInDriverRef drv, AudioServerPlugInHostRef host) {
    (void)drv;
    gHost = host;
    mach_timebase_info_data_t tb;
    mach_timebase_info(&tb);
    Float64 ticksPerSec = 1e9 * ((Float64)tb.denom / (Float64)tb.numer);
    gHostTicksPerFrame = ticksPerSec / kSampleRate;
    memset(gRing, 0, sizeof(gRing));
    return noErr;
}

static OSStatus BA_CreateDevice(AudioServerPlugInDriverRef d, CFDictionaryRef desc, const AudioServerPlugInClientInfo* ci, AudioObjectID* out) {
    (void)d; (void)desc; (void)ci; (void)out;
    return kAudioHardwareUnsupportedOperationError;
}
static OSStatus BA_DestroyDevice(AudioServerPlugInDriverRef d, AudioObjectID id) {
    (void)d; (void)id;
    return kAudioHardwareUnsupportedOperationError;
}
static OSStatus BA_AddDeviceClient(AudioServerPlugInDriverRef d, AudioObjectID id, const AudioServerPlugInClientInfo* ci) {
    (void)d; (void)id; (void)ci; return noErr;
}
static OSStatus BA_RemoveDeviceClient(AudioServerPlugInDriverRef d, AudioObjectID id, const AudioServerPlugInClientInfo* ci) {
    (void)d; (void)id; (void)ci; return noErr;
}
static OSStatus BA_PerformDeviceConfigurationChange(AudioServerPlugInDriverRef d, AudioObjectID id, UInt64 a, void* info) {
    (void)d; (void)id; (void)a; (void)info; return noErr;
}
static OSStatus BA_AbortDeviceConfigurationChange(AudioServerPlugInDriverRef d, AudioObjectID id, UInt64 a, void* info) {
    (void)d; (void)id; (void)a; (void)info; return noErr;
}

static Boolean BA_HasProperty(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr) {
    (void)d; (void)pid;
    if (obj == kObjectID_PlugIn) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass:
            case kAudioObjectPropertyOwner:
            case kAudioObjectPropertyManufacturer:
            case kAudioObjectPropertyOwnedObjects:
            case kAudioPlugInPropertyDeviceList:
            case kAudioPlugInPropertyTranslateUIDToDevice:
            case kAudioPlugInPropertyResourceBundle:
                return true;
            default: return false;
        }
    }
    if (obj == kObjectID_Device) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass:
            case kAudioObjectPropertyOwner:
            case kAudioObjectPropertyName:
            case kAudioObjectPropertyManufacturer:
            case kAudioObjectPropertyOwnedObjects:
            case kAudioDevicePropertyDeviceUID:
            case kAudioDevicePropertyModelUID:
            case kAudioDevicePropertyTransportType:
            case kAudioDevicePropertyRelatedDevices:
            case kAudioDevicePropertyClockDomain:
            case kAudioDevicePropertyDeviceIsAlive:
            case kAudioDevicePropertyDeviceIsRunning:
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertyStreams:
            case kAudioObjectPropertyControlList:
            case kAudioDevicePropertySafetyOffset:
            case kAudioDevicePropertyNominalSampleRate:
            case kAudioDevicePropertyAvailableNominalSampleRates:
            case kAudioDevicePropertyIsHidden:
            case kAudioDevicePropertyZeroTimeStampPeriod:
                return true;
            default: return false;
        }
    }
    if (obj == kObjectID_Stream_Input || obj == kObjectID_Stream_Output) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass:
            case kAudioObjectPropertyOwner:
            case kAudioStreamPropertyIsActive:
            case kAudioStreamPropertyDirection:
            case kAudioStreamPropertyTerminalType:
            case kAudioStreamPropertyStartingChannel:
            case kAudioStreamPropertyLatency:
            case kAudioStreamPropertyVirtualFormat:
            case kAudioStreamPropertyPhysicalFormat:
            case kAudioStreamPropertyAvailableVirtualFormats:
            case kAudioStreamPropertyAvailablePhysicalFormats:
                return true;
            default: return false;
        }
    }
    return false;
}

static OSStatus BA_IsPropertySettable(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, Boolean* out) {
    (void)d; (void)obj; (void)pid; (void)addr;
    *out = false;
    return noErr;
}

static OSStatus BA_GetPropertyDataSize(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, UInt32 qSize, const void* qData, UInt32* outSize) {
    (void)d; (void)pid; (void)qSize; (void)qData;
    if (obj == kObjectID_PlugIn) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass:
            case kAudioObjectPropertyOwner: *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyManufacturer:
            case kAudioPlugInPropertyResourceBundle: *outSize = sizeof(CFStringRef); return noErr;
            case kAudioObjectPropertyOwnedObjects:
            case kAudioPlugInPropertyDeviceList:
            case kAudioPlugInPropertyTranslateUIDToDevice: *outSize = sizeof(AudioObjectID); return noErr;
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    if (obj == kObjectID_Device) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass:
            case kAudioObjectPropertyOwner:
            case kAudioDevicePropertyTransportType:
            case kAudioDevicePropertyClockDomain:
            case kAudioDevicePropertyDeviceIsAlive:
            case kAudioDevicePropertyDeviceIsRunning:
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertySafetyOffset:
            case kAudioDevicePropertyIsHidden:
            case kAudioDevicePropertyZeroTimeStampPeriod:
                *outSize = sizeof(UInt32); return noErr;
            case kAudioObjectPropertyName:
            case kAudioObjectPropertyManufacturer:
            case kAudioDevicePropertyDeviceUID:
            case kAudioDevicePropertyModelUID:
                *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyRelatedDevices:
                *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioObjectPropertyControlList:
                *outSize = 0; return noErr;
            case kAudioObjectPropertyOwnedObjects:
                *outSize = 2 * sizeof(AudioObjectID); return noErr;
            case kAudioDevicePropertyStreams:
                *outSize = (addr->mScope == kAudioObjectPropertyScopeGlobal) ? 2 * sizeof(AudioObjectID) : sizeof(AudioObjectID);
                return noErr;
            case kAudioDevicePropertyNominalSampleRate:
                *outSize = sizeof(Float64); return noErr;
            case kAudioDevicePropertyAvailableNominalSampleRates:
                *outSize = sizeof(AudioValueRange); return noErr;
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    if (obj == kObjectID_Stream_Input || obj == kObjectID_Stream_Output) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass:
            case kAudioObjectPropertyOwner:
            case kAudioStreamPropertyIsActive:
            case kAudioStreamPropertyDirection:
            case kAudioStreamPropertyTerminalType:
            case kAudioStreamPropertyStartingChannel:
            case kAudioStreamPropertyLatency:
                *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyVirtualFormat:
            case kAudioStreamPropertyPhysicalFormat:
                *outSize = sizeof(AudioStreamBasicDescription); return noErr;
            case kAudioStreamPropertyAvailableVirtualFormats:
            case kAudioStreamPropertyAvailablePhysicalFormats:
                *outSize = sizeof(AudioStreamRangedDescription); return noErr;
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    return kAudioHardwareBadObjectError;
}

static OSStatus BA_GetPropertyData(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, UInt32 qSize, const void* qData, UInt32 inSize, UInt32* outSize, void* outData) {
    (void)d; (void)pid; (void)inSize;
    if (obj == kObjectID_PlugIn) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass: *(AudioClassID*)outData = kAudioObjectClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyClass: *(AudioClassID*)outData = kAudioPlugInClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *(AudioObjectID*)outData = kAudioObjectUnknown; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioObjectPropertyManufacturer: *(CFStringRef*)outData = CFSTR("acoyfellow/blue"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioPlugInPropertyResourceBundle: *(CFStringRef*)outData = CFSTR(""); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioObjectPropertyOwnedObjects:
            case kAudioPlugInPropertyDeviceList:
                *(AudioObjectID*)outData = kObjectID_Device; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioPlugInPropertyTranslateUIDToDevice: {
                AudioObjectID dev = kAudioObjectUnknown;
                if (qSize == sizeof(CFStringRef) && qData && CFEqual(*(CFStringRef*)qData, CFSTR("dev.acoyfellow.blue.audio.loopback")))
                    dev = kObjectID_Device;
                *(AudioObjectID*)outData = dev; *outSize = sizeof(AudioObjectID); return noErr;
            }
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    if (obj == kObjectID_Device) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass: *(AudioClassID*)outData = kAudioObjectClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyClass: *(AudioClassID*)outData = kAudioDeviceClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *(AudioObjectID*)outData = kObjectID_PlugIn; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioObjectPropertyName: *(CFStringRef*)outData = CFSTR("Blue Voice Loopback"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioObjectPropertyManufacturer: *(CFStringRef*)outData = CFSTR("acoyfellow/blue"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyDeviceUID: *(CFStringRef*)outData = CFSTR("dev.acoyfellow.blue.audio.loopback"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyModelUID: *(CFStringRef*)outData = CFSTR("dev.acoyfellow.blue.audio.model"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyTransportType: *(UInt32*)outData = kAudioDeviceTransportTypeVirtual; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyRelatedDevices: *(AudioObjectID*)outData = kObjectID_Device; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioDevicePropertyClockDomain: *(UInt32*)outData = 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyDeviceIsAlive: *(UInt32*)outData = 1; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyDeviceIsRunning: *(UInt32*)outData = (gIOUsers > 0) ? 1 : 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice: *(UInt32*)outData = 1; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertySafetyOffset:
            case kAudioDevicePropertyIsHidden: *(UInt32*)outData = 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyZeroTimeStampPeriod: *(UInt32*)outData = kRingFrames; *outSize = sizeof(UInt32); return noErr;
            case kAudioObjectPropertyControlList: *outSize = 0; return noErr;
            case kAudioObjectPropertyOwnedObjects: {
                AudioObjectID* ids = (AudioObjectID*)outData;
                ids[0] = kObjectID_Stream_Input; ids[1] = kObjectID_Stream_Output;
                *outSize = 2 * sizeof(AudioObjectID); return noErr;
            }
            case kAudioDevicePropertyStreams: {
                AudioObjectID* ids = (AudioObjectID*)outData;
                if (addr->mScope == kAudioObjectPropertyScopeInput) { ids[0] = kObjectID_Stream_Input; *outSize = sizeof(AudioObjectID); }
                else if (addr->mScope == kAudioObjectPropertyScopeOutput) { ids[0] = kObjectID_Stream_Output; *outSize = sizeof(AudioObjectID); }
                else { ids[0] = kObjectID_Stream_Input; ids[1] = kObjectID_Stream_Output; *outSize = 2 * sizeof(AudioObjectID); }
                return noErr;
            }
            case kAudioDevicePropertyNominalSampleRate: *(Float64*)outData = kSampleRate; *outSize = sizeof(Float64); return noErr;
            case kAudioDevicePropertyAvailableNominalSampleRates: {
                AudioValueRange r = { kSampleRate, kSampleRate };
                *(AudioValueRange*)outData = r; *outSize = sizeof(AudioValueRange); return noErr;
            }
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    if (obj == kObjectID_Stream_Input || obj == kObjectID_Stream_Output) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass: *(AudioClassID*)outData = kAudioObjectClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyClass: *(AudioClassID*)outData = kAudioStreamClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *(AudioObjectID*)outData = kObjectID_Device; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioStreamPropertyIsActive: *(UInt32*)outData = 1; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyDirection: *(UInt32*)outData = (obj == kObjectID_Stream_Input) ? 1 : 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyTerminalType: *(UInt32*)outData = (obj == kObjectID_Stream_Input) ? kAudioStreamTerminalTypeMicrophone : kAudioStreamTerminalTypeSpeaker; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyStartingChannel: *(UInt32*)outData = 1; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyLatency: *(UInt32*)outData = 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyVirtualFormat:
            case kAudioStreamPropertyPhysicalFormat:
                *(AudioStreamBasicDescription*)outData = gStreamDesc; *outSize = sizeof(AudioStreamBasicDescription); return noErr;
            case kAudioStreamPropertyAvailableVirtualFormats:
            case kAudioStreamPropertyAvailablePhysicalFormats: {
                AudioStreamRangedDescription rd = { gStreamDesc, { kSampleRate, kSampleRate } };
                *(AudioStreamRangedDescription*)outData = rd; *outSize = sizeof(AudioStreamRangedDescription); return noErr;
            }
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    return kAudioHardwareBadObjectError;
}

static OSStatus BA_SetPropertyData(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, UInt32 qs, const void* qd, UInt32 s, const void* data) {
    (void)d; (void)obj; (void)pid; (void)addr; (void)qs; (void)qd; (void)s; (void)data;
    return kAudioHardwareUnsupportedOperationError;
}

static OSStatus BA_StartIO(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid) {
    (void)d; (void)obj; (void)cid;
    pthread_mutex_lock(&gStateLock);
    if (gIOUsers == 0) {
        gAnchorHostTime = mach_absolute_time();
        memset(gRing, 0, sizeof(gRing));
    }
    gIOUsers++;
    pthread_mutex_unlock(&gStateLock);
    return noErr;
}

static OSStatus BA_StopIO(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid) {
    (void)d; (void)obj; (void)cid;
    pthread_mutex_lock(&gStateLock);
    if (gIOUsers > 0) gIOUsers--;
    if (gIOUsers == 0) memset(gRing, 0, sizeof(gRing));
    pthread_mutex_unlock(&gStateLock);
    return noErr;
}

static OSStatus BA_GetZeroTimeStamp(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, Float64* outSampleTime, UInt64* outHostTime, UInt64* outSeed) {
    (void)d; (void)obj; (void)cid;
    UInt64 now = mach_absolute_time();
    Float64 ticksPerCycle = gHostTicksPerFrame * (Float64)kRingFrames;
    UInt64 cycles = (now >= gAnchorHostTime) ? (UInt64)((Float64)(now - gAnchorHostTime) / ticksPerCycle) : 0;
    *outSampleTime = (Float64)(cycles * kRingFrames);
    *outHostTime = gAnchorHostTime + (UInt64)((Float64)cycles * ticksPerCycle);
    *outSeed = 1;
    return noErr;
}

static OSStatus BA_WillDoIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, UInt32 op, Boolean* willDo, Boolean* inPlace) {
    (void)d; (void)obj; (void)cid;
    *willDo = (op == kAudioServerPlugInIOOperationWriteMix || op == kAudioServerPlugInIOOperationReadInput);
    *inPlace = true;
    return noErr;
}

static OSStatus BA_BeginIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo* info) {
    (void)d; (void)obj; (void)cid; (void)op; (void)frames; (void)info; return noErr;
}

static OSStatus BA_DoIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, AudioObjectID stream, UInt32 cid, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo* info, void* mainBuf, void* secBuf) {
    (void)d; (void)obj; (void)stream; (void)cid; (void)secBuf;
    Float32* buf = (Float32*)mainBuf;
    UInt64 startFrame = (op == kAudioServerPlugInIOOperationWriteMix)
        ? (UInt64)info->mOutputTime.mSampleTime
        : (UInt64)info->mInputTime.mSampleTime;
    UInt32 idx = (UInt32)(startFrame % kRingFrames);

    if (op == kAudioServerPlugInIOOperationWriteMix) {
        UInt32 first = (idx + frames <= kRingFrames) ? frames : (kRingFrames - idx);
        memcpy(&gRing[idx * kNumChannels], buf, first * kNumChannels * sizeof(Float32));
        if (first < frames) {
            memcpy(&gRing[0], &buf[first * kNumChannels], (frames - first) * kNumChannels * sizeof(Float32));
        }
    } else if (op == kAudioServerPlugInIOOperationReadInput) {
        UInt32 first = (idx + frames <= kRingFrames) ? frames : (kRingFrames - idx);
        memcpy(buf, &gRing[idx * kNumChannels], first * kNumChannels * sizeof(Float32));
        if (first < frames) {
            memcpy(&buf[first * kNumChannels], &gRing[0], (frames - first) * kNumChannels * sizeof(Float32));
        }
    }
    return noErr;
}

static OSStatus BA_EndIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo* info) {
    (void)d; (void)obj; (void)cid; (void)op; (void)frames; (void)info; return noErr;
}

static AudioServerPlugInDriverInterface gInterface = {
    NULL,
    BA_QueryInterface,
    BA_AddRef,
    BA_Release,
    BA_Initialize,
    BA_CreateDevice,
    BA_DestroyDevice,
    BA_AddDeviceClient,
    BA_RemoveDeviceClient,
    BA_PerformDeviceConfigurationChange,
    BA_AbortDeviceConfigurationChange,
    BA_HasProperty,
    BA_IsPropertySettable,
    BA_GetPropertyDataSize,
    BA_GetPropertyData,
    BA_SetPropertyData,
    BA_StartIO,
    BA_StopIO,
    BA_GetZeroTimeStamp,
    BA_WillDoIOOperation,
    BA_BeginIOOperation,
    BA_DoIOOperation,
    BA_EndIOOperation,
};

static AudioServerPlugInDriverInterface* gInterfacePtr = &gInterface;

void* BlueAudio_Create(CFAllocatorRef alloc, CFUUIDRef typeUUID) {
    (void)alloc;
    if (CFEqual(typeUUID, kAudioServerPlugInTypeUUID)) {
        return &gInterfacePtr;
    }
    return NULL;
}
