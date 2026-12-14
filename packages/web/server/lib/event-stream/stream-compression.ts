import { constants, createDeflateRaw } from 'node:zlib';
import type { Deflate } from 'node:zlib';

export const EVENT_STREAM_WS_DEFLATE_TAG = 0x01;

const TAG_BYTE = Buffer.from([EVENT_STREAM_WS_DEFLATE_TAG]);

export interface EventStreamFrameCompressor {
  send(serializedFrame: string, deliver: (wireFrame: Buffer) => void): void;
  close(): void;
}

export function createEventStreamFrameCompressor(onError: (error: Error) => void): EventStreamFrameCompressor {
  const deflate: Deflate = createDeflateRaw({ level: 9 });
  let failed = false;
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const fail = (error: Error) => {
    if (failed || closed) return;
    failed = true;
    onError(error);
  };

  deflate.on('error', (error: Error) => fail(error));

  const send = (serializedFrame: string, deliver: (wireFrame: Buffer) => void) => {
    if (closed || failed) return;
    queue = queue.then(() => new Promise<void>((resolve) => {
      const chunks: Buffer[] = [];
      const onData = (chunk: Buffer) => {
        chunks.push(Buffer.from(chunk));
      };
      deflate.on('data', onData);
      deflate.write(Buffer.from(serializedFrame, 'utf8'), (writeError) => {
        if (writeError) {
          deflate.off('data', onData);
          fail(writeError);
          resolve();
          return;
        }
        deflate.flush(constants.Z_SYNC_FLUSH, () => {
          deflate.off('data', onData);
          if (!failed) {
            deliver(Buffer.concat([TAG_BYTE, ...chunks]));
          }
          resolve();
        });
      });
    }));
  };

  const close = () => {
    if (closed) return;
    closed = true;
    deflate.close();
  };

  return { send, close };
}