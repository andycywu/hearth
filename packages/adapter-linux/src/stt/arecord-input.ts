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
 *
 * A capture that comes up as noise is opened again (`settle`). On the ReSpeaker 4-Mic HAT with this kernel's
 * driver, the same device at the same settings in a silent room read a floor of rms 0.005 on one open and 0.29,
 * 0.39, 0.56 on others — white, or a steady rumble, on all four channels alike — and stayed that way for as long as
 * the capture was held (2026-12-02; the Pi report has the thirteen readings). A voice at a metre is 0.02–0.04 at
 * that gain. A box that drew a bad open heard nothing for the rest of its run and looked exactly like a quiet room:
 * forty minutes, no wake. This is a stopgap for that board, not a cure: it rolls the dice again and says that it did.
 */
import type { AudioFormat, AudioInput } from "@hearthkit/edge-voice";
import { systemSpawner, type Spawner } from "./process.js";

/** What a capture's first moments were, and what was done about it. */
export interface SettleReport {
  /** Which open this was, from 1. */
  open: number;
  /** The quietest 100 ms in the window, rms as a fraction of full scale. */
  floor: number;
  /** `settled`: kept. `reopening`: too loud to be a room; closed and opened again. `gave-up`: too loud, and kept anyway — the opens are spent. */
  verdict: "settled" | "reopening" | "gave-up";
}

export interface SettleOptions {
  /**
   * The quietest 100 ms of the window must be at or under this. Default 0.04. The quietest and not the average: a
   * room with a television on has gaps, and a capture that came up as noise has none — its level does not move.
   * A room loud without a pause for the whole window is taken for noise too; that costs it the reopens and nothing else.
   */
  limit?: number;
  /** How long a capture is watched before it is believed. Default 1500 ms. Audio is passed on meanwhile; a good open costs no time. */
  windowMs?: number;
  /** How many opens in all. Default 5. */
  opens?: number;
  /** The pause between closing one and opening the next. Default 300 ms. */
  pauseMs?: number;
  onReport?: (report: SettleReport) => void;
  sleep?: (ms: number) => Promise<void>;
}

export const SETTLE_LIMIT = 0.04;

export interface ArecordInputOptions {
  /** ALSA capture device; `default` follows `/etc/asound.conf`. */
  device: string;
  format: AudioFormat;
  spawn?: Spawner;
  /** How much unread audio is kept while the consumer is busy; older audio is dropped. Default 2000 ms. */
  maxBufferedMs?: number;
  /** Watch each capture's first moments and open it again if it came up as noise. Absent: the first open is the capture. */
  settle?: SettleOptions;
}

export function createArecordInput(o: ArecordInputOptions): AudioInput {
  const spawn = o.spawn ?? systemSpawner;
  let proc: ReturnType<Spawner> | undefined;
  let closed = false;

  /** One `arecord`, from start to its end. `stop.asked` set by us is a clean end; anything else ending it is the device going away. */
  async function* capture(stop: { asked: boolean }): AsyncGenerator<Uint8Array> {
    const mine = spawn("arecord", [
      "-D", o.device, "-f", "S16_LE", "-r", String(o.format.sampleRate),
      "-c", String(o.format.channels), "-t", "raw", "-q",
    ]);
    proc = mine;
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
    const source = mine.stdout;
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
      if (stop.asked) return;
      const chunk = queue.shift();
      if (chunk) { queued -= chunk.byteLength; yield chunk; continue; }
      if (ended) break;
      await new Promise<void>((resolve) => { wake = resolve; });
      wake = undefined;
    }
    const over = (): boolean => closed || stop.asked;
    if (readFault !== undefined && !over()) throw readFault instanceof Error ? readFault : new Error(String(readFault));
    const code = await mine.exit;
    // Closed on purpose is the end of the stream; anything else is the device going away.
    if (!over()) {
      const why = mine.stderr().trim() || (code === null ? "could not be started" : `exit ${code}`);
      throw new Error(`arecord stopped capturing from "${o.device}": ${why}`);
    }
  }

  return {
    format: o.format,

    open() {
      const settle = o.settle;
      if (!settle) return capture({ asked: false });
      return (async function* () {
        const limit = settle.limit ?? SETTLE_LIMIT;
        const opens = Math.max(1, settle.opens ?? 5);
        const sleep = settle.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
        const perWindow = Math.max(1, Math.round(o.format.sampleRate * o.format.channels / 10));   // samples in 100 ms
        const windows = Math.max(1, Math.round((settle.windowMs ?? 1_500) / 100));
        for (let open = 1; ; open++) {
          const stop = { asked: false };
          // The quietest 100 ms so far, measured as the audio goes by. Nothing is held back for it.
          let sum = 0, n = 0, seen = 0, floor = Infinity;
          let judged = false;
          let again = false;
          for await (const chunk of capture(stop)) {
            if (!judged) {
              const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
              for (let i = 0; i + 1 < chunk.byteLength && seen < windows; i += 2) {
                const s = view.getInt16(i, true) / 32768;
                sum += s * s;
                if (++n === perWindow) { floor = Math.min(floor, Math.sqrt(sum / n)); sum = 0; n = 0; seen++; }
              }
              if (seen >= windows) {
                judged = true;
                const loud = floor > limit;
                const verdict = !loud ? "settled" : open < opens ? "reopening" : "gave-up";
                settle.onReport?.({ open, floor, verdict });
                if (verdict === "reopening") { again = true; stop.asked = true; }
              }
            }
            // What a noisy open heard is still passed on: withholding it would cost a good open its first second and a half.
            yield chunk;
            if (again) break;
          }
          if (!again || closed) return;
          proc?.kill();
          await proc?.exit.catch(() => null);
          await sleep(settle.pauseMs ?? 300);
          if (closed) return;
        }
      })();
    },

    async close() {
      closed = true;
      proc?.kill();
    },
  };
}
