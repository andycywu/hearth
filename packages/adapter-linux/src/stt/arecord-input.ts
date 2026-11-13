/**
 * The microphone, as a stream.
 *
 * `voice.ts` records a fixed window to a file and reads it back; that cannot
 * feed a streaming recogniser, which wants audio as it is spoken. This runs
 * `arecord` to stdout as raw PCM and yields it chunk by chunk — nothing is
 * written to disk and nothing is copied except to keep a sample whole.
 *
 * The process is always drained, even when nobody is pulling from the stream: a capture process whose pipe fills
 * overruns, and on the ReSpeaker's driver an overrun is the end of the capture.
 */
import type { AudioFormat, AudioInput } from "@hearthkit/edge-voice";
import { systemSpawner, type Spawner } from "./process.js";

export interface ArecordInputOptions {
  /** ALSA capture device; `default` follows `/etc/asound.conf`. */
  device: string;
  format: AudioFormat;
  spawn?: Spawner;
  /** How much unread audio is kept while the consumer is busy; older audio is dropped. Default 2000 ms. */
  maxBufferedMs?: number;
}

export function createArecordInput(o: ArecordInputOptions): AudioInput {
  const spawn = o.spawn ?? systemSpawner;
  let proc: ReturnType<Spawner> | undefined;
  let closed = false;

  return {
    format: o.format,

    open() {
      return (async function* () {
        proc = spawn("arecord", [
          "-D", o.device, "-f", "S16_LE", "-r", String(o.format.sampleRate),
          "-c", String(o.format.channels), "-t", "raw", "-q",
        ]);
        // The process is read as fast as it writes, whatever the consumer is doing. Read on demand, a consumer that
        // stopped pulling — the pipeline waiting 12.8 s for a hosted recogniser, 2026-11-13 — left the pipe to fill,
        // `arecord` reported `overrun!!! (at least 6744 ms long)`, could not restart the ReSpeaker's driver
        // (`xrun: prepare error: Input/output error`) and exited: one sentence was heard and the box went deaf.
        // What piles up while nobody is listening is the room during a turn, which nothing wants; only the newest
        // `maxBufferedMs` of it is kept.
        const maxBytes = Math.max(2, Math.round((o.format.sampleRate * o.format.channels * 2 * (o.maxBufferedMs ?? 2_000)) / 1000));
        const queue: Uint8Array[] = [];
        let queued = 0;
        let ended = false;
        let readFault: unknown;
        let wake: (() => void) | undefined;
        const source = proc.stdout;
        void (async () => {
          let spare: number | undefined;       // an odd trailing byte, held for the next chunk
          try {
            for await (const raw of source) {
              let chunk = raw;
              if (spare !== undefined) {
                const joined = new Uint8Array(chunk.byteLength + 1);
                joined[0] = spare;
                joined.set(chunk, 1);
                chunk = joined;
                spare = undefined;
              }
              if (chunk.byteLength % 2 === 1) {
                spare = chunk[chunk.byteLength - 1];
                chunk = chunk.subarray(0, chunk.byteLength - 1);
              }
              if (chunk.byteLength === 0) continue;
              queue.push(chunk);
              queued += chunk.byteLength;
              // Whole chunks are dropped, and every chunk is a whole number of samples, so what is left stays aligned.
              while (queued > maxBytes && queue.length > 1) queued -= queue.shift()!.byteLength;
              wake?.();
            }
          } catch (err) {
            readFault = err;
          } finally {
            ended = true;
            wake?.();
          }
        })();
        for (;;) {
          const chunk = queue.shift();
          if (chunk) { queued -= chunk.byteLength; yield chunk; continue; }
          if (ended) break;
          await new Promise<void>((resolve) => { wake = resolve; });
          wake = undefined;
        }
        if (readFault !== undefined && !closed) throw readFault instanceof Error ? readFault : new Error(String(readFault));
        const code = await proc.exit;
        // Closed on purpose is the end of the stream; anything else is the device going away.
        if (!closed) {
          const why = proc.stderr().trim() || (code === null ? "could not be started" : `exit ${code}`);
          throw new Error(`arecord stopped capturing from "${o.device}": ${why}`);
        }
      })();
    },

    async close() {
      closed = true;
      proc?.kill();
    },
  };
}
