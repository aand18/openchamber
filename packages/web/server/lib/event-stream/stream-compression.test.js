import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';

import { FrameReader } from './frame-reader.test-support.js';
import { RECORDED_DELTA_FRAMES } from './recorded-delta-frames.fixture.js';
import { EVENT_STREAM_WS_DEFLATE_TAG, createEventStreamFrameCompressor } from './stream-compression.js';

const compressAll = async (frames) => {
  const wire = [];
  const errors = [];
  const compressor = createEventStreamFrameCompressor((error) => errors.push(error));
  for (const frame of frames) {
    await new Promise((resolve) => {
      compressor.send(frame, (buffer) => {
        wire.push(buffer);
        resolve();
      });
    });
  }
  compressor.close();
  return { wire, errors };
};

describe('event stream frame compressor', () => {
  it('inflates every frame back to its original bytes, in order, behind the tag', async () => {
    const { wire, errors } = await compressAll(RECORDED_DELTA_FRAMES);
    expect(errors).toEqual([]);
    const reader = new FrameReader();
    const frames = await reader.pushAll(wire);
    expect(frames).toEqual(RECORDED_DELTA_FRAMES.map((frame) => JSON.parse(frame)));
    for (const buffer of wire) {
      expect(buffer).toBeInstanceOf(Buffer);
      expect(buffer[0]).toBe(EVENT_STREAM_WS_DEFLATE_TAG);
    }
  });

  it('keeps the per-message flush overhead at or below 15 bytes', async () => {
    const { wire } = await compressAll(RECORDED_DELTA_FRAMES);
    const flushedTotal = wire.reduce((total, buffer) => total + buffer.length, 0);
    const oneShotTotal = deflateRawSync(Buffer.from(RECORDED_DELTA_FRAMES.join('\n'), 'utf8')).length;
    const perMessage = (flushedTotal - oneShotTotal) / RECORDED_DELTA_FRAMES.length;
    expect(perMessage).toBeLessThanOrEqual(15);
  });

  it('compresses the recorded shapes well below their wire size', async () => {
    const { wire } = await compressAll(RECORDED_DELTA_FRAMES);
    const originalTotal = Buffer.byteLength(RECORDED_DELTA_FRAMES.join('\n'), 'utf8');
    const compressedTotal = wire.reduce((total, buffer) => total + buffer.length, 0);
    expect(compressedTotal * 4).toBeLessThan(originalTotal);
  });
});