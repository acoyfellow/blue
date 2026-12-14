/*
 * Lock-free SPSC audio frame FIFO for BlueAudio.driver.
 * Immune to CoreAudio IO thread jitter and mismatched buffer sizes (e.g. 512 vs 480).
 * Zero third-party code. MIT License (acoyfellow/blue).
 */
#ifndef BLUE_AUDIO_RING_H
#define BLUE_AUDIO_RING_H

#include <stdatomic.h>
#include <stdint.h>
#include <string.h>

#define BLUE_RING_CHANNELS 2
#define BLUE_RING_FRAMES   16384 /* power of 2 (~341 ms @ 48 kHz) */
#define BLUE_RING_MASK     (BLUE_RING_FRAMES - 1)

typedef struct {
    float            samples[BLUE_RING_FRAMES * BLUE_RING_CHANNELS];
    _Atomic uint64_t writeHead;
    _Atomic uint64_t readHead;
} BlueFifo;

static inline void blue_fifo_reset(BlueFifo* f) {
    atomic_store_explicit(&f->writeHead, 0, memory_order_relaxed);
    atomic_store_explicit(&f->readHead, 0, memory_order_relaxed);
    memset(f->samples, 0, sizeof(f->samples));
}

static inline void blue_fifo_write(BlueFifo* f, const float* src, uint32_t frames) {
    if (frames == 0 || frames >= BLUE_RING_FRAMES) return;
    uint64_t w = atomic_load_explicit(&f->writeHead, memory_order_relaxed);
    uint64_t r = atomic_load_explicit(&f->readHead, memory_order_acquire);

    /* If consumer fell behind or isn't running, drop oldest frames so FIFO never stalls */
    if (w - r + frames >= BLUE_RING_FRAMES) {
        uint64_t newR = (w + frames) - (BLUE_RING_FRAMES / 2);
        atomic_store_explicit(&f->readHead, newR, memory_order_release);
    }

    uint32_t idx = (uint32_t)(w & BLUE_RING_MASK);
    uint32_t first = (idx + frames <= BLUE_RING_FRAMES) ? frames : (BLUE_RING_FRAMES - idx);
    memcpy(&f->samples[idx * BLUE_RING_CHANNELS], src, first * BLUE_RING_CHANNELS * sizeof(float));
    if (first < frames) {
        memcpy(&f->samples[0], &src[first * BLUE_RING_CHANNELS], (frames - first) * BLUE_RING_CHANNELS * sizeof(float));
    }
    atomic_store_explicit(&f->writeHead, w + frames, memory_order_release);
}

static inline void blue_fifo_read(BlueFifo* f, float* dst, uint32_t frames) {
    if (frames == 0) return;
    uint64_t r = atomic_load_explicit(&f->readHead, memory_order_relaxed);
    uint64_t w = atomic_load_explicit(&f->writeHead, memory_order_acquire);
    uint64_t avail = (w > r) ? (w - r) : 0;

    /* Clamp latency if writer got far ahead (> 4096 frames / ~85 ms) */
    if (avail > 4096 && avail > frames) {
        r = w - frames;
        avail = frames;
    }

    uint32_t toRead = (avail >= frames) ? frames : (uint32_t)avail;
    if (toRead > 0) {
        uint32_t idx = (uint32_t)(r & BLUE_RING_MASK);
        uint32_t first = (idx + toRead <= BLUE_RING_FRAMES) ? toRead : (BLUE_RING_FRAMES - idx);
        memcpy(dst, &f->samples[idx * BLUE_RING_CHANNELS], first * BLUE_RING_CHANNELS * sizeof(float));
        if (first < toRead) {
            memcpy(&dst[first * BLUE_RING_CHANNELS], &f->samples[0], (toRead - first) * BLUE_RING_CHANNELS * sizeof(float));
        }
        atomic_store_explicit(&f->readHead, r + toRead, memory_order_release);
    }
    if (toRead < frames) {
        memset(&dst[toRead * BLUE_RING_CHANNELS], 0, (frames - toRead) * BLUE_RING_CHANNELS * sizeof(float));
    }
}

#endif
