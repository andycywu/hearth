/**
 * What each turn was and how long each part of it took, written down on the box.
 *
 * Until now a turn left nothing behind but lines in a terminal. The owner's live sessions were read off pasted
 * scrollback, and "7 to 15 seconds a turn, 4 to 6 of it recognition" was arithmetic done by eye. A latency cannot be
 * brought down by something that does not keep it.
 *
 * One JSON line per turn, appended to `~/.local/state/hearth/turns.jsonl`: when, which conversation, what was asked,
 * each step with its outcome and what was read back, the reply, and the time each stage took. `hearth turns` reads
 * it back as counts and percentiles; `hearth turns --forget` deletes it.
 *
 * Since 2026-12-01 a line also says what the box believed about the room when the turn began and which of those
 * facts the turn changed, who did the planning (this box, or ModelPilot, and what ModelPilot said it cost), and how
 * long the person took from the wake word to the end of their sentence. A record of actions without the state they
 * were taken in cannot be replayed or learned from; and "recognition takes five seconds" means little without
 * knowing how long the sentence before it was.
 *
 * This is the household's data and it is treated as that:
 *
 *  - It stays on the box. Nothing here sends it anywhere, and nothing else reads it.
 *  - It never holds audio, a picture or a credential. A record is built from named fields and anything that is not
 *    text, a number or a flag is dropped on the way in — a buffer handed to it by mistake is not written.
 *  - With `--quiet-transcripts` the words that were said and the words of the reply are left out; outcomes and
 *    timings are still kept.
 *  - It is bounded: past `maxBytes` the file is moved aside to `turns.1.jsonl`, replacing the one before, so the box
 *    holds at most two files' worth.
 *  - A record that cannot be written never fails the turn. It is said once and then not again.
 */
import { appendFile, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export interface TurnRecord {
  /** When the turn began, ISO 8601. */
  at: string;
  /** The conversation it belonged to (session.ts); opaque. */
  session?: string;
  from: "spoken" | "typed";
  /** The session's language when the turn ended. */
  language?: string;
  /** The words acted on. Absent with `--quiet-transcripts`. */
  heard?: string;
  /** The recogniser's confidence in them, when it gave one. */
  confidence?: number;
  /** One line per step, as the terminal shows them: `tv.audio.set_volume(level=45) — verified · wanted … · read 45`. */
  steps?: string[];
  /** verified / unverified / unsupported / failed / denied / satisfied, counted over the steps. */
  outcomes?: Record<string, number>;
  /** The reply. Absent with `--quiet-transcripts`. */
  reply?: string;
  /** The turn ended on a question ("Switch to HDMI 3? Say yes or no."). */
  asked?: boolean;
  /** The reply was spoken by the fallback engine, and why. */
  speechFallback?: string;
  /** The turn threw; the message. */
  error?: string;
  /**
   * The room as the box believed it when the turn began — one known fact per line, as the model is shown them — and
   * the facts that were different when it ended. `from` is absent where nothing was known before.
   */
  world?: { before?: string[]; changed?: Record<string, { from?: unknown; to?: unknown }> };
  /**
   * Who planned. `local`: plans this box closed with no model; `remote`: plans ModelPilot made; `fallback`: ModelPilot
   * was asked, gave nothing usable, and this box planned; `chat`: conversation turns, always a model call; `cost`:
   * what ModelPilot reported its plans cost, in USD — absent when it reported nothing, which is not the same as free.
   */
  model?: { local?: number; remote?: number; fallback?: number; chat?: number; cost?: number };
  /** Milliseconds. Each is absent when that stage did not happen or was not measured. */
  ms: {
    /** The box began listening for the command (the wake word, or a question it had just asked) → end of speech. */
    listen?: number;
    /** Length of the recording that was recognised. */
    audio?: number;
    /** End of speech → transcript. */
    recognise?: number;
    /** Transcript → reply text: planning, acting, reading back, or the model's answer. */
    answer?: number;
    /** Start of the turn → first sound of the reply. */
    firstSound?: number;
    /** Start of the turn → the turn is over, spoken reply included. */
    turn?: number;
  };
}

export interface TurnLog {
  /** Append one record. Never throws. */
  write(record: TurnRecord): Promise<void>;
  path: string;
}

export interface TurnLogDeps {
  appendFile(path: string, text: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  size(path: string): Promise<number>;
  rename(from: string, to: string): Promise<void>;
}

const systemDeps: TurnLogDeps = {
  appendFile: (path, text) => appendFile(path, text, { mode: 0o600 }),
  mkdir: async (path) => { await mkdir(path, { recursive: true, mode: 0o700 }); },
  size: async (path) => { try { return (await stat(path)).size; } catch { return 0; } },
  rename: (from, to) => rename(from, to),
};

/** `$XDG_STATE_HOME/hearth`, or `~/.local/state/hearth`. */
export function turnLogDir(env: Record<string, string | undefined>): string {
  return join(env.XDG_STATE_HOME?.trim() || join(env.HOME?.trim() || homedir(), ".local", "state"), "hearth");
}

export const TURN_LOG_MAX_BYTES = 1_000_000;

export function createTurnLog(o: {
  dir: string;
  /** Leave out what was said and what was answered. */
  redact?: boolean | undefined;
  maxBytes?: number;
  deps?: TurnLogDeps;
  /** Told once, the first time a record cannot be written. */
  onError?: (message: string) => void;
}): TurnLog {
  const deps = o.deps ?? systemDeps;
  const path = join(o.dir, "turns.jsonl");
  const maxBytes = o.maxBytes ?? TURN_LOG_MAX_BYTES;
  let ready = false;
  let complained = false;
  return {
    path,
    async write(record) {
      try {
        if (!ready) { await deps.mkdir(o.dir); ready = true; }
        const kept = plain(o.redact ? withoutWords(record) : record);
        if (await deps.size(path) > maxBytes) await deps.rename(path, join(o.dir, "turns.1.jsonl"));
        await deps.appendFile(path, JSON.stringify(kept) + "\n");
      } catch (err) {
        if (!complained) { complained = true; o.onError?.(err instanceof Error ? err.message : String(err)); }
      }
    },
  };
}

function withoutWords(record: TurnRecord): TurnRecord {
  const { heard: _heard, reply: _reply, ...rest } = record;
  return rest;
}

/**
 * Only text, numbers, flags, and lists and objects of those. Anything else — a buffer, a function, a class instance —
 * is dropped, so a recording or a frame that reached a record by mistake does not reach the disk. Long text is cut:
 * a record is a line, not a document.
 */
export function plain(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return value.length > 2_000 ? value.slice(0, 2_000) + "…" : value;
  if (depth > 4) return undefined;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => plain(v, depth + 1)).filter((v) => v !== undefined);
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const kept = plain(v, depth + 1);
      if (kept !== undefined) out[k] = kept;
    }
    return out;
  }
  return undefined;
}

/** Every record on the box, oldest first. A line that is not a record is skipped, not fatal. */
export async function readTurns(dir: string, read: (path: string) => Promise<string> = (p) => readFile(p, "utf8")): Promise<TurnRecord[]> {
  const records: TurnRecord[] = [];
  for (const name of ["turns.1.jsonl", "turns.jsonl"]) {
    let text: string;
    try { text = await read(join(dir, name)); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as TurnRecord;
        if (r && typeof r.at === "string" && r.ms && typeof r.ms === "object") records.push(r);
      } catch { /* a torn last line after a power cut is not a reason to show nothing */ }
    }
  }
  return records;
}

/** Delete both files. Returns how many there were. */
export async function forgetTurns(dir: string, remove: (path: string) => Promise<void> = (p) => rm(p)): Promise<number> {
  let removed = 0;
  for (const name of ["turns.1.jsonl", "turns.jsonl"]) {
    try { await remove(join(dir, name)); removed++; } catch { /* not there */ }
  }
  return removed;
}

/** The value at a fraction of the way through the sorted list (nearest rank). */
export function percentile(values: number[], p: number): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

const STAGES: Array<[keyof TurnRecord["ms"], string]> = [
  ["listen", "listening → end of speech"],
  ["recognise", "end of speech → transcript"],
  ["answer", "transcript → reply text"],
  ["firstSound", "start of turn → first sound"],
  ["turn", "whole turn"],
];

const OUTCOME_ORDER = ["verified", "satisfied", "unverified", "unsupported", "failed", "denied", "skipped"];

/** `7 verified, 1 failed` over every step of every record; empty when no step was recorded. */
function stepsSaid(records: TurnRecord[]): string {
  const outcomes: Record<string, number> = {};
  for (const r of records) for (const [k, n] of Object.entries(r.outcomes ?? {})) outcomes[k] = (outcomes[k] ?? 0) + n;
  return OUTCOME_ORDER.filter((k) => outcomes[k]).map((k) => `${outcomes[k]} ${k}`).join(", ");
}

/** Who planned, over every record that says: "6 on this box with no model, 2 by ModelPilot ($0.0031 reported), …". */
function planningSaid(records: TurnRecord[]): string {
  const sum = (key: keyof NonNullable<TurnRecord["model"]>): number => records.reduce((n, r) => n + (r.model?.[key] ?? 0), 0);
  const [local, remote, fallback, chat, cost] = [sum("local"), sum("remote"), sum("fallback"), sum("chat"), sum("cost")];
  return [
    local ? `${local} on this box with no model` : "",
    remote ? `${remote} by ModelPilot${cost ? ` ($${cost.toFixed(4)} reported)` : " (no cost reported)"}` : "",
    fallback ? `${fallback} on this box after ModelPilot gave nothing usable` : "",
    chat ? `${chat} conversation turn${chat === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(", ");
}

/**
 * The same record as `hearth report` carries it: a few note lines of counts and times, and none of the words. A
 * report is pasted into an issue; what a household said does not go with it.
 */
export function turnNotes(records: TurnRecord[]): string[] {
  if (!records.length) return [];
  const spoken = records.filter((r) => r.from === "spoken").length;
  const steps = stepsSaid(records);
  const planning = planningSaid(records);
  const notes = [
    `turn log: ${records.length} turn${records.length === 1 ? "" : "s"} recorded on this box, ${records[0]!.at.slice(0, 10)} to ${records[records.length - 1]!.at.slice(0, 10)} ` +
      `(${spoken} spoken, ${records.length - spoken} typed)${steps ? `; steps: ${steps}` : ""}`,
  ];
  if (planning) notes.push(`turn log: planned ${planning}`);
  const times: string[] = [];
  for (const [key, label] of STAGES) {
    const values = records.map((r) => r.ms[key]).filter((v): v is number => typeof v === "number");
    if (values.length) times.push(`${label} median ${Math.round(percentile(values, 0.5)!)} ms, p95 ${Math.round(percentile(values, 0.95)!)} (n ${values.length})`);
  }
  if (times.length) notes.push(`turn log: ${times.join("; ")}`);
  return notes;
}

/** `hearth turns`: how many, how they ended, and how long each stage took. */
export function summarizeTurns(records: TurnRecord[]): string {
  if (!records.length) return "No turns recorded on this box yet.\n";
  const spoken = records.filter((r) => r.from === "spoken").length;
  const lines: string[] = [
    `${records.length} turn${records.length === 1 ? "" : "s"} recorded, ${records[0]!.at.slice(0, 10)} to ${records[records.length - 1]!.at.slice(0, 10)}: ` +
      `${spoken} spoken, ${records.length - spoken} typed.`,
  ];
  const said = stepsSaid(records);
  if (said) lines.push(`Steps: ${said}.`);
  const planning = planningSaid(records);
  if (planning) lines.push(`Planned: ${planning}.`);
  const changed = records.filter((r) => r.world?.changed && Object.keys(r.world.changed).length).length;
  if (records.some((r) => r.world)) lines.push(`${changed} turn${changed === 1 ? "" : "s"} changed what the box knows about the room.`);
  const asked = records.filter((r) => r.asked).length;
  const fallback = records.filter((r) => r.speechFallback).length;
  const errors = records.filter((r) => r.error).length;
  const notes = [
    asked ? `${asked} ended on a question` : "",
    fallback ? `${fallback} spoken by the fallback voice` : "",
    errors ? `${errors} ended in an error` : "",
  ].filter(Boolean);
  if (notes.length) lines.push(`${notes.join("; ")}.`);
  lines.push("", "How long (ms)            n   median      p95", "-----------------------------------------------");
  for (const [key, label] of STAGES) {
    const values = records.map((r) => r.ms[key]).filter((v): v is number => typeof v === "number");
    if (!values.length) continue;
    lines.push(`${label.padEnd(28)} ${String(values.length).padStart(4)} ${String(Math.round(percentile(values, 0.5)!)).padStart(8)} ${String(Math.round(percentile(values, 0.95)!)).padStart(8)}`);
  }
  return lines.join("\n") + "\n";
}

/** Count the four words (and the others) over a turn's record lines: `… — verified · wanted …` → `{ verified: 1 }`. */
export function outcomesOf(steps: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of steps) {
    const status = / — ([a-z]+)/.exec(line)?.[1];
    if (status) out[status] = (out[status] ?? 0) + 1;
  }
  return out;
}

/** What `watchTurn` needs of an agent: its picture of the room and its count of who planned. */
export interface TurnWatched {
  world: { dump(): Record<string, { value: unknown }>; summarize(): string };
  planning: { snapshot(): { deterministic: number; model: number; remote: number; localFallback: number; chatTurns: number; observedCost: number } };
}

/**
 * Note the room and the planning counters as a turn begins; call the result when it ends for what changed.
 *
 * The state is the box's *belief* — what it read back or was told, with whatever staleness that has — not a fresh
 * reading of the television taken for the record's sake: a record that sent the set six queries a turn would slow
 * the thing it measures.
 */
export function watchTurn(agent: TurnWatched): () => Pick<TurnRecord, "world" | "model"> {
  const before = valuesOf(agent.world.dump());
  const known = agent.world.summarize().split("\n").filter(Boolean);
  const counted = agent.planning.snapshot();
  return () => {
    const after = valuesOf(agent.world.dump());
    const changed: Record<string, { from?: unknown; to?: unknown }> = {};
    for (const path of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      if (same(before[path], after[path])) continue;
      changed[path] = { ...(path in before ? { from: before[path] } : {}), ...(path in after ? { to: after[path] } : {}) };
    }
    const now = agent.planning.snapshot();
    const model: NonNullable<TurnRecord["model"]> = {};
    const add = (key: keyof typeof model, n: number): void => { if (n > 0) model[key] = n; };
    add("local", now.deterministic - counted.deterministic);
    add("remote", now.remote - counted.remote + (now.model - counted.model));
    add("fallback", now.localFallback - counted.localFallback);
    add("chat", now.chatTurns - counted.chatTurns);
    add("cost", Math.round((now.observedCost - counted.observedCost) * 1e6) / 1e6);
    const world = { ...(known.length ? { before: known } : {}), ...(Object.keys(changed).length ? { changed } : {}) };
    return { ...(Object.keys(world).length ? { world } : {}), ...(Object.keys(model).length ? { model } : {}) };
  };
}

function valuesOf(dump: Record<string, { value: unknown }>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(dump).map(([path, fact]) => [path, fact.value]));
}

function same(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));
}
