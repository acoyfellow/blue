/*
 * BlueAudio — minimal, auditable CoreAudio AudioServerPlugIn driver (4 one-way devices).
 *
 * Pair A (Blue speaks into FaceTime — zero FaceTime AEC cancellation):
 *   - "Blue Out" (output-only, dev.acoyfellow.blue.audio.out) -> writes gRingSpeak
 *   - "Blue Mic" (input-only,  dev.acoyfellow.blue.audio.mic) -> reads  gRingSpeak
 *
 * Pair B (FaceTime speaks into Blue — 100% digital, zero speakers):
 *   - "Blue Ear" (output-only, dev.acoyfellow.blue.audio.ear) -> writes gRingHear
 *   - "Blue Tap" (input-only,  dev.acoyfellow.blue.audio.tap) -> reads  gRingHear
 *
 * Because each device is strictly 1-way (either input-only OR output-only),
 * FaceTime's VPAUAggregateAudioDevice never sees Blue's output on its mic device,
 * so Acoustic Echo Cancellation never cancels Blue's speech.
 *
 * Zero third-party code. MIT License (acoyfellow/blue).
 */
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <stdint.h>
#include <string.h>
#include "ring.h"

enum {
    kObjectID_PlugIn      = kAudioObjectPlugInObject,

    kObjectID_Dev_Out     = 10,
    kObjectID_Stream_Out  = 11,

    kObjectID_Dev_Mic     = 20,
    kObjectID_Stream_Mic  = 21,

    kObjectID_Dev_Ear     = 30,
    kObjectID_Stream_Ear  = 31,

    kObjectID_Dev_Tap     = 40,
    kObjectID_Stream_Tap  = 41,
};

#define kSampleRate       48000.0
#define kNumChannels      2
#define kRingFrames       16384
#define kRingSamples      (kRingFrames * kNumChannels)
#define kNumDevices       4

typedef BlueFifo BlueRing;

typedef struct {
    AudioObjectID devId;
    AudioObjectID streamId;
    Boolean       isInput;
    const char*   name;
    const char*   uid;
    BlueRing*     ring;
    UInt32        ioUsers;
    UInt64        anchorHostTime;
} BlueDevice;

static pthread_mutex_t gStateLock = PTHREAD_MUTEX_INITIALIZER;
static UInt32          gRefCount = 0;
static Float64         gHostTicksPerFrame = 0.0;
static BlueRing        gRingSpeak;
static BlueRing        gRingHear;
static const AudioServerPlugInHostInterface* gHost = NULL;

static BlueDevice gDevices[kNumDevices] = {
    { kObjectID_Dev_Out, kObjectID_Stream_Out, false, "Blue Out", "dev.acoyfellow.blue.audio.out", &gRingSpeak, 0, 0 },
    { kObjectID_Dev_Mic, kObjectID_Stream_Mic, true,  "Blue Mic", "dev.acoyfellow.blue.audio.mic", &gRingSpeak, 0, 0 },
    { kObjectID_Dev_Ear, kObjectID_Stream_Ear, false, "Blue Ear", "dev.acoyfellow.blue.audio.ear", &gRingHear,  0, 0 },
    { kObjectID_Dev_Tap, kObjectID_Stream_Tap, true,  "Blue Tap", "dev.acoyfellow.blue.audio.tap", &gRingHear,  0, 0 },
};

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

static BlueDevice* findDevice(AudioObjectID id) {
    for (int i = 0; i < kNumDevices; i++) {
        if (gDevices[i].devId == id) return &gDevices[i];
    }
    return NULL;
}

static BlueDevice* findByStream(AudioObjectID sid) {
    for (int i = 0; i < kNumDevices; i++) {
        if (gDevices[i].streamId == sid) return &gDevices[i];
    }
    return NULL;
}

static Boolean scopeMatches(const BlueDevice* dev, AudioObjectPropertyScope scope) {
    if (scope == kAudioObjectPropertyScopeGlobal) return true;
    return dev->isInput ? (scope == kAudioObjectPropertyScopeInput) : (scope == kAudioObjectPropertyScopeOutput);
}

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
    blue_fifo_reset(&gRingSpeak);
    blue_fifo_reset(&gRingHear);
    return noErr;
}

static OSStatus BA_CreateDevice(AudioServerPlugInDriverRef d, CFDictionaryRef desc, const AudioServerPlugInClientInfo* ci, AudioObjectID* out) {
    (void)d; (void)desc; (void)ci; (void)out;
    return kAudioHardwareUnsupportedOperationError;
}
static OSStatus BA_DestroyDevice(AudioServerPlugInDriverRef d, AudioObjectID id) {
    (void)d; (void)id; return kAudioHardwareUnsupportedOperationError;
}

typedef struct {
    UInt32 clientID;
    int    isFaceTime;
} BlueClient;

static BlueClient gClients[64];
static pthread_mutex_t gClientLock = PTHREAD_MUTEX_INITIALIZER;

static int isFaceTimeBundle(CFStringRef bundleID) {
    /* Return 1 (route to Blue Tap) for FaceTime/VPAU/avconferenced; return 0 (route to Blue Mic) for Chrome/agent players */
    if (!bundleID) return 1; /* VPAUAggregateAudioDevice often has NULL bundleID */
    char buf[128];
    if (!CFStringGetCString(bundleID, buf, sizeof(buf), kCFStringEncodingUTF8)) return 1;
    if (strstr(buf, "Chrome") != NULL || strstr(buf, "chrome") != NULL || strstr(buf, "BlueAudioBridge") != NULL || strstr(buf, "blue-audio-play") != NULL) {
        return 0; /* Agent audio -> Blue Mic -> FaceTime */
    }
    return 1; /* FaceTime / VPAU / avconferenced -> Blue Tap -> Chrome my-ax */
}

static void registerClient(UInt32 cid, int isFT) {
    pthread_mutex_lock(&gClientLock);
    for (int i = 0; i < 64; i++) {
        if (gClients[i].clientID == cid || gClients[i].clientID == 0) {
            gClients[i].clientID = cid;
            gClients[i].isFaceTime = isFT;
            break;
        }
    }
    pthread_mutex_unlock(&gClientLock);
}

static void unregisterClient(UInt32 cid) {
    pthread_mutex_lock(&gClientLock);
    for (int i = 0; i < 64; i++) {
        if (gClients[i].clientID == cid) {
            gClients[i].clientID = 0;
            gClients[i].isFaceTime = 0;
        }
    }
    pthread_mutex_unlock(&gClientLock);
}

static int clientIsFaceTime(UInt32 cid) {
    for (int i = 0; i < 64; i++) {
        if (gClients[i].clientID == cid) return gClients[i].isFaceTime;
    }
    return 0;
}

static OSStatus BA_AddDeviceClient(AudioServerPlugInDriverRef d, AudioObjectID id, const AudioServerPlugInClientInfo* ci) {
    (void)d; (void)id;
    if (ci) registerClient(ci->mClientID, isFaceTimeBundle(ci->mBundleID));
    return noErr;
}
static OSStatus BA_RemoveDeviceClient(AudioServerPlugInDriverRef d, AudioObjectID id, const AudioServerPlugInClientInfo* ci) {
    (void)d; (void)id;
    if (ci) unregisterClient(ci->mClientID);
    return noErr;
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
    BlueDevice* dev = findDevice(obj);
    if (dev) {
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
            case kAudioDevicePropertyNominalSampleRate:
            case kAudioDevicePropertyAvailableNominalSampleRates:
            case kAudioDevicePropertyIsHidden:
            case kAudioDevicePropertyZeroTimeStampPeriod:
            case kAudioDevicePropertyStreams:
            case kAudioObjectPropertyControlList:
                return true;
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertySafetyOffset:
            case kAudioDevicePropertyPreferredChannelsForStereo:
            case kAudioDevicePropertyPreferredChannelLayout:
                return scopeMatches(dev, addr->mScope);
            default: return false;
        }
    }
    if (findByStream(obj)) {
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

static OSStatus BA_IsPropertySettable(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, Boolean* outSettable) {
    (void)d; (void)obj; (void)pid; (void)addr;
    *outSettable = false;
    return noErr;
}

static OSStatus BA_GetPropertyDataSize(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, UInt32 qSize, const void* qData, UInt32* outSize) {
    (void)d; (void)pid; (void)qSize; (void)qData;
    if (obj == kObjectID_PlugIn) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass: *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioObjectPropertyManufacturer:
            case kAudioPlugInPropertyResourceBundle: *outSize = sizeof(CFStringRef); return noErr;
            case kAudioObjectPropertyOwnedObjects:
            case kAudioPlugInPropertyDeviceList: *outSize = kNumDevices * sizeof(AudioObjectID); return noErr;
            case kAudioPlugInPropertyTranslateUIDToDevice: *outSize = sizeof(AudioObjectID); return noErr;
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    BlueDevice* dev = findDevice(obj);
    if (dev) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass: *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner:
            case kAudioDevicePropertyRelatedDevices: *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioObjectPropertyName:
            case kAudioObjectPropertyManufacturer:
            case kAudioDevicePropertyDeviceUID:
            case kAudioDevicePropertyModelUID: *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyTransportType:
            case kAudioDevicePropertyClockDomain:
            case kAudioDevicePropertyDeviceIsAlive:
            case kAudioDevicePropertyDeviceIsRunning:
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertySafetyOffset:
            case kAudioDevicePropertyIsHidden:
            case kAudioDevicePropertyZeroTimeStampPeriod: *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyNominalSampleRate: *outSize = sizeof(Float64); return noErr;
            case kAudioDevicePropertyAvailableNominalSampleRates: *outSize = sizeof(AudioValueRange); return noErr;
            case kAudioDevicePropertyPreferredChannelsForStereo: *outSize = 2 * sizeof(UInt32); return noErr;
            case kAudioDevicePropertyPreferredChannelLayout:
                *outSize = offsetof(AudioChannelLayout, mChannelDescriptions) + kNumChannels * sizeof(AudioChannelDescription);
                return noErr;
            case kAudioObjectPropertyOwnedObjects:
            case kAudioDevicePropertyStreams:
                *outSize = scopeMatches(dev, addr->mScope) ? sizeof(AudioObjectID) : 0;
                return noErr;
            case kAudioObjectPropertyControlList: *outSize = 0; return noErr;
            default: return kAudioHardwareUnknownPropertyError;
        }
    }
    if (findByStream(obj)) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass:
            case kAudioObjectPropertyClass: *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioStreamPropertyIsActive:
            case kAudioStreamPropertyDirection:
            case kAudioStreamPropertyTerminalType:
            case kAudioStreamPropertyStartingChannel:
            case kAudioStreamPropertyLatency: *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyVirtualFormat:
            case kAudioStreamPropertyPhysicalFormat: *outSize = sizeof(AudioStreamBasicDescription); return noErr;
            case kAudioStreamPropertyAvailableVirtualFormats:
            case kAudioStreamPropertyAvailablePhysicalFormats: *outSize = sizeof(AudioStreamRangedDescription); return noErr;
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
            case kAudioPlugInPropertyDeviceList: {
                AudioObjectID* ids = (AudioObjectID*)outData;
                for (int i = 0; i < kNumDevices; i++) ids[i] = gDevices[i].devId;
                *outSize = kNumDevices * sizeof(AudioObjectID);
                return noErr;
            }
            case kAudioPlugInPropertyTranslateUIDToDevice: {
                AudioObjectID found = kAudioObjectUnknown;
                if (qSize == sizeof(CFStringRef) && qData) {
                    CFStringRef q = *(const CFStringRef*)qData;
                    for (int i = 0; i < kNumDevices; i++) {
                        CFStringRef uid = CFStringCreateWithCString(NULL, gDevices[i].uid, kCFStringEncodingUTF8);
                        if (CFEqual(q, uid)) found = gDevices[i].devId;
                        CFRelease(uid);
                    }
                }
                *(AudioObjectID*)outData = found; *outSize = sizeof(AudioObjectID); return noErr;
            }
            default: return kAudioHardwareUnknownPropertyError;
        }
    }

    BlueDevice* dev = findDevice(obj);
    if (dev) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass: *(AudioClassID*)outData = kAudioObjectClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyClass: *(AudioClassID*)outData = kAudioDeviceClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *(AudioObjectID*)outData = kObjectID_PlugIn; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioObjectPropertyName:
                *(CFStringRef*)outData = CFStringCreateWithCString(NULL, dev->name, kCFStringEncodingUTF8);
                *outSize = sizeof(CFStringRef); return noErr;
            case kAudioObjectPropertyManufacturer: *(CFStringRef*)outData = CFSTR("acoyfellow/blue"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyDeviceUID:
                *(CFStringRef*)outData = CFStringCreateWithCString(NULL, dev->uid, kCFStringEncodingUTF8);
                *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyModelUID: *(CFStringRef*)outData = CFSTR("dev.acoyfellow.blue.audio.model.v2"); *outSize = sizeof(CFStringRef); return noErr;
            case kAudioDevicePropertyTransportType: *(UInt32*)outData = kAudioDeviceTransportTypeVirtual; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyRelatedDevices: *(AudioObjectID*)outData = dev->devId; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioDevicePropertyClockDomain: *(UInt32*)outData = 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyDeviceIsAlive: *(UInt32*)outData = 1; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyDeviceIsRunning: *(UInt32*)outData = (dev->ioUsers > 0) ? 1 : 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
                *(UInt32*)outData = scopeMatches(dev, addr->mScope) ? 1 : 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyLatency: *(UInt32*)outData = 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertySafetyOffset: *(UInt32*)outData = 64; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyIsHidden: *(UInt32*)outData = 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyZeroTimeStampPeriod: *(UInt32*)outData = kRingFrames; *outSize = sizeof(UInt32); return noErr;
            case kAudioDevicePropertyNominalSampleRate: *(Float64*)outData = kSampleRate; *outSize = sizeof(Float64); return noErr;
            case kAudioDevicePropertyAvailableNominalSampleRates: {
                AudioValueRange r = { kSampleRate, kSampleRate };
                *(AudioValueRange*)outData = r; *outSize = sizeof(AudioValueRange); return noErr;
            }
            case kAudioDevicePropertyPreferredChannelsForStereo: {
                UInt32* ch = (UInt32*)outData; ch[0] = 1; ch[1] = 2; *outSize = 2 * sizeof(UInt32); return noErr;
            }
            case kAudioDevicePropertyPreferredChannelLayout: {
                AudioChannelLayout* l = (AudioChannelLayout*)outData;
                memset(l, 0, inSize);
                l->mChannelLayoutTag = kAudioChannelLayoutTag_UseChannelDescriptions;
                l->mNumberChannelDescriptions = kNumChannels;
                l->mChannelDescriptions[0].mChannelLabel = kAudioChannelLabel_Left;
                l->mChannelDescriptions[1].mChannelLabel = kAudioChannelLabel_Right;
                *outSize = offsetof(AudioChannelLayout, mChannelDescriptions) + kNumChannels * sizeof(AudioChannelDescription);
                return noErr;
            }
            case kAudioObjectPropertyOwnedObjects:
            case kAudioDevicePropertyStreams:
                if (scopeMatches(dev, addr->mScope)) {
                    *(AudioObjectID*)outData = dev->streamId;
                    *outSize = sizeof(AudioObjectID);
                } else {
                    *outSize = 0;
                }
                return noErr;
            case kAudioObjectPropertyControlList: *outSize = 0; return noErr;
            default: return kAudioHardwareUnknownPropertyError;
        }
    }

    BlueDevice* sdev = findByStream(obj);
    if (sdev) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyBaseClass: *(AudioClassID*)outData = kAudioObjectClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyClass: *(AudioClassID*)outData = kAudioStreamClassID; *outSize = sizeof(AudioClassID); return noErr;
            case kAudioObjectPropertyOwner: *(AudioObjectID*)outData = sdev->devId; *outSize = sizeof(AudioObjectID); return noErr;
            case kAudioStreamPropertyIsActive: *(UInt32*)outData = 1; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyDirection: *(UInt32*)outData = sdev->isInput ? 1 : 0; *outSize = sizeof(UInt32); return noErr;
            case kAudioStreamPropertyTerminalType:
                *(UInt32*)outData = sdev->isInput ? kAudioStreamTerminalTypeMicrophone : kAudioStreamTerminalTypeSpeaker;
                *outSize = sizeof(UInt32); return noErr;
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

static OSStatus BA_SetPropertyData(AudioServerPlugInDriverRef d, AudioObjectID obj, pid_t pid, const AudioObjectPropertyAddress* addr, UInt32 qSize, const void* qData, UInt32 inSize, const void* inData) {
    (void)d; (void)obj; (void)pid; (void)addr; (void)qSize; (void)qData; (void)inSize; (void)inData;
    return kAudioHardwareUnsupportedOperationError;
}

static OSStatus BA_StartIO(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid) {
    (void)d; (void)cid;
    BlueDevice* dev = findDevice(obj);
    if (!dev) return kAudioHardwareBadObjectError;
    pthread_mutex_lock(&gStateLock);
    if (dev->ioUsers == 0) {
        dev->anchorHostTime = mach_absolute_time();
        if (!dev->isInput) blue_fifo_reset(dev->ring);
    }
    dev->ioUsers++;
    pthread_mutex_unlock(&gStateLock);
    return noErr;
}

static OSStatus BA_StopIO(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid) {
    (void)d; (void)cid;
    BlueDevice* dev = findDevice(obj);
    if (!dev) return kAudioHardwareBadObjectError;
    pthread_mutex_lock(&gStateLock);
    if (dev->ioUsers > 0) dev->ioUsers--;
    if (dev->ioUsers == 0 && !dev->isInput) blue_fifo_reset(dev->ring);
    pthread_mutex_unlock(&gStateLock);
    return noErr;
}

static OSStatus BA_GetZeroTimeStamp(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, Float64* outSampleTime, UInt64* outHostTime, UInt64* outSeed) {
    (void)d; (void)cid;
    BlueDevice* dev = findDevice(obj);
    if (!dev) return kAudioHardwareBadObjectError;
    UInt64 now = mach_absolute_time();
    Float64 ticksPerCycle = gHostTicksPerFrame * (Float64)kRingFrames;
    UInt64 cycles = (now >= dev->anchorHostTime) ? (UInt64)((Float64)(now - dev->anchorHostTime) / ticksPerCycle) : 0;
    *outSampleTime = (Float64)(cycles * kRingFrames);
    *outHostTime = dev->anchorHostTime + (UInt64)((Float64)cycles * ticksPerCycle);
    *outSeed = 1;
    return noErr;
}

static OSStatus BA_WillDoIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, UInt32 op, Boolean* willDo, Boolean* inPlace) {
    (void)d; (void)cid;
    BlueDevice* dev = findDevice(obj);
    if (!dev) { *willDo = false; *inPlace = true; return kAudioHardwareBadObjectError; }
    *willDo = dev->isInput
        ? (op == kAudioServerPlugInIOOperationReadInput)
        : (op == kAudioServerPlugInIOOperationWriteMix);
    *inPlace = true;
    return noErr;
}

static OSStatus BA_BeginIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, UInt32 cid, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo* info) {
    (void)d; (void)obj; (void)cid; (void)op; (void)frames; (void)info; return noErr;
}

static OSStatus BA_DoIOOperation(AudioServerPlugInDriverRef d, AudioObjectID obj, AudioObjectID stream, UInt32 cid, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo* info, void* mainBuf, void* secBuf) {
    (void)d; (void)stream; (void)info; (void)secBuf;
    BlueDevice* dev = findDevice(obj);
    if (!dev) return kAudioHardwareBadObjectError;

    Float32* buf = (Float32*)mainBuf;
    if (op == kAudioServerPlugInIOOperationWriteMix && !dev->isInput) {
        /* Smart cross-route on Blue Out: FaceTime/avconferenced -> gRingHear (Blue Tap), Chrome/other -> gRingSpeak (Blue Mic)! */
        (void)cid; BlueRing* target = dev->ring; /* strict 1-way: routing done by BlueChromeRouter process tap */
        blue_fifo_write(target, buf, frames);
    } else if (op == kAudioServerPlugInIOOperationReadInput && dev->isInput) {
        blue_fifo_read(dev->ring, buf, frames);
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
