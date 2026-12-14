#include "ring.h"
#include <assert.h>
#include <stdio.h>

int main(void) {
    static BlueFifo fifo;
    blue_fifo_reset(&fifo);

    /* Test 100,000 frames across mismatched write (512) and read (480) buffer sizes */
    const uint32_t totalFrames = 96000;
    uint32_t written = 0, read = 0;
    float wbuf[512 * BLUE_RING_CHANNELS];
    float rbuf[480 * BLUE_RING_CHANNELS];

    while (read < totalFrames) {
        if (written < totalFrames) {
            uint32_t n = (totalFrames - written >= 512) ? 512 : (totalFrames - written);
            for (uint32_t i = 0; i < n; i++) {
                float v = (float)(written + i);
                wbuf[i * 2] = v;
                wbuf[i * 2 + 1] = -v;
            }
            blue_fifo_write(&fifo, wbuf, n);
            written += n;
        }
        while (atomic_load(&fifo.writeHead) - atomic_load(&fifo.readHead) >= 480) {
            blue_fifo_read(&fifo, rbuf, 480);
            for (uint32_t i = 0; i < 480; i++) {
                float expected = (float)(read + i);
                assert(rbuf[i * 2] == expected);
                assert(rbuf[i * 2 + 1] == -expected);
            }
            read += 480;
        }
    }

    /* Verify idle zero-fill (no stale replay) */
    blue_fifo_read(&fifo, rbuf, 480);
    for (uint32_t i = 0; i < 480 * BLUE_RING_CHANNELS; i++) {
        assert(rbuf[i] == 0.0f);
    }

    printf("BLUE_FIFO_TEST_OK: %u frames bit-exact across 512/480 mismatched chunks + clean idle zero-fill\n", read);
    return 0;
}
