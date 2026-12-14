// Test-side mirror of the client inflate path: one persistent InflateRaw per
// connection, tag byte stripped, one JSON frame per WS message (the server
// flushes per message). Product code owns the browser implementation
// (Compression Streams in packages/ui); this reader exists so server tests can
// decode what the compressor put on the wire.
import { constants, createInflateRaw } from 'node:zlib';

export class FrameReader {
  constructor() {
    this.inflater = createInflateRaw();
    this.chunks = [];
    this.inflater.on('data', (chunk) => this.chunks.push(Buffer.from(chunk)));
  }

  async push(raw) {
    if (!(raw instanceof Buffer)) return [JSON.parse(raw)];
    const body = raw.subarray(1);
    return new Promise((resolve, reject) => {
      this.inflater.write(body, (writeError) => {
        if (writeError) {
          reject(writeError);
          return;
        }
        this.inflater.flush(constants.Z_SYNC_FLUSH, () => {
          const text = Buffer.concat(this.chunks).toString('utf8');
          this.chunks = [];
          try {
            resolve([JSON.parse(text)]);
          } catch (error) {
            reject(error);
          }
        });
      });
    });
  }

  async pushAll(rawFrames) {
    const frames = [];
    for (const raw of rawFrames) frames.push(...await this.push(raw));
    return frames;
  }
}