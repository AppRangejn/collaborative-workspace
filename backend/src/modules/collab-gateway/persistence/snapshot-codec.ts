import { promisify } from 'node:util';
import * as zlib from 'node:zlib';
import { SnapshotStateEncoding } from '../../../generated/prisma/enums.js';

// Built into Node >= 22.15 (see "engines"); the async variants run on the libuv thread pool, so compressing a
// multi-megabyte snapshot does not block the collab gateway's event loop.
if (typeof zlib.zstdCompress !== 'function') {
  throw new Error(`Node ${process.version} has no built-in zstd; Node >= 22.15 is required for version snapshots`);
}
const zstdCompress = promisify(zlib.zstdCompress);
const zstdDecompress = promisify(zlib.zstdDecompress);

/** Level 6 compresses Yjs state noticeably better than the default (3) and snapshots are written rarely. */
const ZSTD_LEVEL = 6;

export interface EncodedSnapshotState {
  state: Uint8Array<ArrayBuffer>;
  stateEncoding: SnapshotStateEncoding;
}

export async function encodeSnapshotState(update: Uint8Array): Promise<EncodedSnapshotState> {
  const compressed = await zstdCompress(update, { params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL } });
  return { state: new Uint8Array(compressed), stateEncoding: SnapshotStateEncoding.ZSTD };
}

export async function decodeSnapshotState(state: Uint8Array, encoding: SnapshotStateEncoding): Promise<Uint8Array> {
  if (encoding === SnapshotStateEncoding.RAW) return state;
  return new Uint8Array(await zstdDecompress(state));
}
