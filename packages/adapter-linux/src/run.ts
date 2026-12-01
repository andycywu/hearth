import { execFile } from "node:child_process";

/**
 * Running a command, behind one function.
 *
 * Every shell call in this adapter goes through here so a test can substitute a
 * recorded transcript — which is the only way the logic gets covered on a
 * machine that isn't the target. It is also the single place that decides a
 * command may not hang forever: a TV agent waiting on `pactl` is a TV agent
 * that has stopped answering.
 */
export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** `signal` ends the command early — a player told to be quiet. A runner that cannot be interrupted may ignore it. */
export type Runner = (cmd: string, args: string[], signal?: AbortSignal) => Promise<RunResult>;

/** Longer than any of these tools should ever take, short enough not to hang a turn. */
const TIMEOUT_MS = 5_000;

export function systemRunner(timeoutMs = TIMEOUT_MS): Runner {
  return (cmd, args, signal) =>
    new Promise<RunResult>((resolve) => {
      // execFile, not exec: no shell, so an app name or a path with a space in
      // it can't turn into shell syntax. Arguments here come from tool calls,
      // which come from a model.
      execFile(cmd, args, { timeout: timeoutMs, encoding: "utf8", ...(signal ? { signal } : {}) }, (err, stdout, stderr) => {
        // A non-zero exit is an ordinary answer to "is this tool here", not an
        // exception — detection asks that question repeatedly.
        const code = err && typeof (err as { code?: unknown }).code === "number"
          ? (err as { code: number }).code
          : err ? 127 : 0;
        // A command that ran past the bound was killed, and left no stderr to say so. Naming it here is what turns
        // "arecord exit 127" into "arecord hung" in a report — the difference between a missing tool and a dead codec.
        const killed = Boolean(err && (err as { killed?: boolean }).killed);
        const said = stderr ?? "";
        resolve({
          code, stdout: stdout ?? "",
          stderr: killed ? `${said}${said && !said.endsWith("\n") ? "\n" : ""}timed out after ${timeoutMs} ms and was killed` : (said || String(err?.message ?? "")),
        });
      });
    });
}
