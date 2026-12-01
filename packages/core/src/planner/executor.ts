import type { Capability, StateEffect, StatePredicate } from "../capabilities/types.js";
import type { CapabilityGraph } from "../capabilities/graph.js";
import type { PolicyEngine, Actor, PolicyAuditEntry } from "../policy/policy.js";
import type { ToolRegistry } from "../tools/registry.js";
import { classifyToolError } from "../tools/result.js";
import type { WorldModel } from "../world/model.js";
import { observeResult } from "../world/from-tools.js";
import { allTrue, evaluate } from "./predicates.js";
import { remainingGap } from "./planner.js";
import type { Action, Plan, PlanOutcome, PlanStep, StepOutcome, StepStatus } from "./types.js";

/**
 * Run a plan, and never assume it worked.
 *
 * `execute -> assume success` is the failure mode this class exists to remove.
 * Switching an input on a TV that ignored the command, and then confidently
 * telling the user it is done, is worse than failing: the world model is now
 * wrong, and every subsequent plan is built on top of that.
 *
 * So each step ends in one of three honest states — the read-back agreed
 * (`verified`), there is no way to check on this device (`unverified`), or the
 * read-back disagreed (`failed`). Collapsing the middle one into either of the
 * others is what makes an agent untrustworthy in both directions.
 */

export interface ConfirmRequest {
  capability: Capability;
  args: Record<string, unknown>;
  prompt: string;
}

export interface PlanExecutorOptions {
  graph: CapabilityGraph;
  world: WorldModel;
  tools: ToolRegistry;
  policy?: PolicyEngine;
  /** Asked when policy says `ask`. Without one, `ask` is treated as a denial. */
  confirm?: (req: ConfirmRequest) => boolean | Promise<boolean>;
  actor?: Actor;
  onStep?: (outcome: StepOutcome) => void;
  /** Every policy decision, for the audit trail. */
  onPolicy?: (entry: PolicyAuditEntry) => void;
  now?: () => number;
  /**
   * How long a read-back may take before the step is `unverified: timed out`. A television that stops answering
   * must not stop the turn, and a read that never came back is not a `failed` — nothing was read to disagree with.
   */
  verifyTimeoutMs?: number;
}

/** Generous: a CEC round trip is under a second, the private module's reads a few; eight is the device-power bound already in the catalogue. */
export const DEFAULT_VERIFY_TIMEOUT_MS = 8_000;

/** What a verification found: the verdict, and the evidence a person can check it against. */
interface Verdict {
  status: "verified" | "unverified" | "failed";
  expected?: string;
  actual?: string;
  detail?: string;
}

export class PlanExecutor {
  constructor(private readonly opts: PlanExecutorOptions) {}

  async run(plan: Plan, signal?: AbortSignal): Promise<PlanOutcome> {
    // A plan that proposed steps and had all of them thrown out did not achieve
    // anything, whatever the goal's predicates say.
    //
    // Found by running the ModelPilot integration against a mock that answered
    // `unverified`: the device was correctly left alone, and the outcome still
    // read `achieved: true` with "nothing to do — it was already how you wanted
    // it", because a free-form goal has no measurable desired state to be short
    // of. Reporting a refusal as success is exactly the class of lie the rest of
    // this design exists to prevent.
    if (!plan.steps.length && plan.rejections?.length) {
      return {
        plan,
        outcomes: [],
        achieved: false,
        unmet: remainingGap(this.opts.world, plan.goal),
        blocked: plan.rejections.map((r) => r.reason).join("; "),
      };
    }

    const outcomes: StepOutcome[] = [];
    for (const step of plan.steps) {
      if (signal?.aborted) break;
      const outcome = await this.runStep(step, plan.id);
      outcomes.push(outcome);
      this.opts.onStep?.(outcome);
      // A required step that failed invalidates everything built on top of it —
      // carrying on would run step 4's "enable game mode" against an input that
      // never switched. Optional steps never stop a plan.
      // A required step that could not run invalidates everything built on top
      // of it — carrying on would enable game mode on an input that never
      // switched.
      if (!step.optional && STOPS.has(outcome.status)) break;
    }

    const unmet = remainingGap(this.opts.world, plan.goal);
    const achieved = outcomes.every((o) => o.step.optional || OK.has(o.status)) && unmet.length === 0;
    return { plan, outcomes, achieved, unmet };
  }

  private async runStep(step: PlanStep, planId: string): Promise<StepOutcome> {
    const world = this.opts.world;

    // Already true? Then doing it again is noise at best — and at worst a second
    // "launch Netflix" on top of the one already playing.
    if (step.verification?.kind === "state" && evaluate(world, step.verification.predicate) === "true") {
      return { step, status: "satisfied", attempts: 0 };
    }
    if (step.expectedResult.length && satisfiedAlready(world, step.expectedResult)) {
      return { step, status: "satisfied", attempts: 0 };
    }

    if (!allTrue(world, step.preconditions)) {
      const blocking = step.preconditions.filter((p) => evaluate(world, p) === "false");
      if (blocking.length) {
        return {
          step,
          status: step.optional ? "skipped" : "failed",
          attempts: 0,
          detail: `precondition not met: ${blocking.map((p) => p.path).join(", ")}`,
        };
      }
      // Only unknowns left: act, and let verification settle it.
    }

    const routes: Action[] = [step.action, ...(step.fallbacks ?? [])];
    let attempts = 0;
    let lastDetail = "";
    let lastEvidence: Pick<StepOutcome, "expected" | "actual"> = {};
    // Set only when every route we tried said "this device cannot", so a plan
    // that ran out of *working* routes is still reported as a failure.
    let unsupported = false;
    // The last capability whose tool errored after being called: its command may have reached the device all the same.
    let lost: Capability | undefined;

    for (const action of routes) {
      const capability = this.opts.graph.get(action.capabilityId);
      if (!capability) {
        lastDetail = `no capability ${action.capabilityId}`;
        continue;
      }

      const gate = await this.gate(capability, action.args, planId);
      if (gate) return { step, status: "denied", attempts, detail: gate, provider: capability.provider };

      const maxRetries = step.maxRetries ?? 1;
      for (let attempt = 0; attempt < maxRetries + 1; attempt++) {
        attempts++;
        const result = await this.invoke(capability, action.args);

        if (result.unsupported) {
          // Permanent on this device, so stop offering it — the same rule the
          // tool layer already applies, one level up where the planner can see
          // it and route to another provider.
          this.opts.graph.withdrawProvider(capability.id, capability.provider, result.detail);
          lastDetail = result.detail;
          unsupported = true;
          break; // next route; retrying an unsupported capability is pointless
        }
        if (!result.ok) {
          lastDetail = result.detail;
          unsupported = false;   // it tried, so this is a bad moment, not absence
          lost = capability;
          continue; // a bad moment, not a missing capability: retry
        }

        // Optimistic write, deliberately below the confidence of a read: it is
        // what we believe until verification agrees or corrects it.
        this.commit(step.expectedResult, "assumed", 0.6);

        const verdict = await this.verify(step, capability);
        const evidence: Pick<StepOutcome, "expected" | "actual"> = {
          ...(verdict.expected !== undefined ? { expected: verdict.expected } : {}),
          ...(verdict.actual !== undefined ? { actual: verdict.actual } : {}),
        };
        if (verdict.status === "verified") {
          // Only for verification that did not *read*. A read-back has already put
          // the device's own answer in the world at full confidence, and
          // overwriting it with what we asked for would replace an observation
          // with a wish — on a quantised control those differ, and the difference
          // is the whole reason the read exists.
          if ((step.verification ?? capability.verification)?.kind !== "read_back") {
            this.commit(step.expectedResult, "tool", 1);
          }
          this.opts.graph.confirm(capability.id, capability.provider);
          return { step, status: "verified", attempts, provider: capability.provider, ...evidence };
        }
        if (verdict.status === "unverified") {
          return {
            step, status: "unverified", attempts, provider: capability.provider,
            detail: verdict.detail ?? reasonFor(capability), ...evidence,
          };
        }
        lastDetail = verdict.detail ?? "the device did not end up in the expected state";
        lastEvidence = evidence;
        lost = undefined;
        // The command was sent and the device read back something else. Sending it again on the same route is a
        // second change to a television someone is watching, made without asking; the retry is for a tool that could
        // not be reached, not for a device that answered. Another route (a fallback provider) may still be tried, and
        // the person is asked whether to try again (report.ts).
        break;
      }
    }

    // Every attempt errored — a timeout, a connection that dropped. That says the *answer* was lost; it does not say
    // the command was. A set that takes a second too long to reply has usually done what it was told, and "I couldn't"
    // about a volume that did change is a false statement in the other direction (found on the simulated television,
    // 2026-12-01). So look once before saying it failed: a read-back that agrees is `verified`, one that disagrees is
    // `failed` with what was read, and a device that still cannot be read leaves the failure as it was.
    if (lost && !unsupported) {
      const verdict = await this.verify(step, lost);
      const evidence: Pick<StepOutcome, "expected" | "actual"> = {
        ...(verdict.expected !== undefined ? { expected: verdict.expected } : {}),
        ...(verdict.actual !== undefined ? { actual: verdict.actual } : {}),
      };
      if (verdict.status === "verified") {
        this.opts.graph.confirm(lost.id, lost.provider);
        return { step, status: "verified", attempts, provider: lost.provider, detail: `its answer was lost (${lastDetail}); read back afterwards`, ...evidence };
      }
      if (verdict.status === "failed") {
        lastDetail = `${lastDetail}; ${verdict.detail ?? "the device did not end up in the expected state"}`;
        lastEvidence = evidence;
      }
    }

    return {
      step,
      status: step.optional ? "skipped" : unsupported ? "unsupported" : "failed",
      attempts,
      ...(lastDetail ? { detail: lastDetail } : {}),
      ...lastEvidence,
    };
  }

  /** Returns a denial reason, or undefined to proceed. */
  private async gate(
    capability: Capability,
    args: Record<string, unknown>,
    planId: string,
  ): Promise<string | undefined> {
    const policy = this.opts.policy;
    if (!policy) return undefined;
    const decision = policy.check({
      capability,
      args,
      actor: this.opts.actor ?? "user",
      world: this.opts.world,
      planId,
    });
    this.opts.onPolicy?.({
      at: this.opts.now?.() ?? Date.now(),
      capabilityId: capability.id,
      actor: this.opts.actor ?? "user",
      decision,
      planId,
    });
    if (decision.effect === "allow") return undefined;
    if (decision.effect === "deny") return decision.reason;
    // `ask` with nobody to ask is a denial, not an allowance. A host that wants
    // unattended operation says so by supplying a handler that answers yes.
    if (!this.opts.confirm) return `${capability.name} needs confirmation, and nothing can ask.`;
    const approved = await this.opts.confirm({ capability, args, prompt: decision.prompt });
    return approved ? undefined : "Declined.";
  }

  private async invoke(
    capability: Capability,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; unsupported: boolean; detail: string; data?: unknown }> {
    if (!capability.tool) {
      return { ok: false, unsupported: true, detail: `${capability.id} has no tool bound` };
    }
    try {
      const raw = await this.opts.tools.call(capability.tool, args);
      // Tools already answer in the `TvResult` envelope, so the taxonomy is not
      // re-derived here — `unsupported` means withdraw, `failed` means retry.
      if (raw && typeof raw === "object" && (raw as { ok?: unknown }).ok === false) {
        const err = raw as { error?: string; message?: string };
        return {
          ok: false,
          unsupported: err.error === "unsupported",
          detail: err.message ?? err.error ?? "failed",
        };
      }
      observeResult(this.opts.world, capability, raw);
      return { ok: true, unsupported: false, detail: "", data: raw };
    } catch (err) {
      const classified = classifyToolError(err);
      return classified.ok
        ? { ok: true, unsupported: false, detail: "" }
        : { ok: false, unsupported: classified.error === "unsupported", detail: classified.message };
    }
  }

  private async verify(step: PlanStep, capability: Capability): Promise<Verdict> {
    const v = step.verification ?? capability.verification;
    if (!v || v.kind === "none") return { status: "unverified" };

    if (v.kind === "read_back") {
      const expected = wanted(v.predicate);
      const reader = this.opts.graph.get(v.capability);
      if (!reader?.tool) {
        return { status: "unverified", expected, actual: "unknown", detail: `nothing here can read it back: ${v.capability} is not available` };
      }
      // Bounded. A read that never returns is `unverified: timed out`, never `failed`: nothing was read to disagree
      // with, and a turn that waits forever on a television that stopped answering is a turn nobody gets a reply to.
      const timeoutMs = this.opts.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;
      const read = await withinMs(this.invoke(reader, {}), timeoutMs);
      if (read === TIMED_OUT) {
        return { status: "unverified", expected, actual: "unknown", detail: `the read-back timed out after ${timeoutMs} ms` };
      }
      if (!read.ok) {
        // Could not look; do not claim failure. `unknown` is the device being unreadable, which is a different fact
        // from "read, and it did not match" — one sends someone to the cable, the other to the command.
        return { status: "unverified", expected, actual: "unknown", detail: `the device could not be read: ${read.detail}` };
      }
      // The same rule as `state` below, and for the same reason: our own
      // optimistic write is sitting on this path already, so a reader that
      // *succeeded without answering* would leave the assumption standing and be
      // read as agreement. Every reader in this repo used to always answer — a
      // TV that reports its volume at all reports a number — so the case never
      // arose until HDMI-CEC, where a device acknowledging
      // `<Give Device Power Status>` and saying nothing is ordinary behaviour.
      // The wrong answer here is the worst one this system can give: a confident
      // `verified` for a console that never woke up.
      const backing = this.opts.world.get(v.predicate.path)?.source;
      if (backing === undefined || backing === "assumed" || backing === "inferred") {
        return { status: "unverified", expected, actual: "unknown", detail: `the device answered without reporting ${v.predicate.path}` };
      }
      const actual = String(this.opts.world.value(v.predicate.path));
      return evaluate(this.opts.world, v.predicate) === "true"
        ? { status: "verified", expected, actual }
        : { status: "failed", expected, actual, detail: `read back ${v.predicate.path} = ${actual}, wanted ${expected}` };
    }

    if (v.kind === "state") {
      const expected = wanted(v.predicate);
      // Our own optimistic write must not be allowed to verify itself. Only
      // evidence counts — a tool read, a probe, a sensor, or the user saying so —
      // otherwise every unverifiable action would report `verified` on the
      // strength of the assumption it just made.
      const backing = this.opts.world.get(v.predicate.path)?.source;
      if (backing === undefined || backing === "assumed" || backing === "inferred") {
        return { status: "unverified", expected, actual: "unknown" };
      }
      const actual = String(this.opts.world.value(v.predicate.path));
      const truth = evaluate(this.opts.world, v.predicate);
      return truth === "true" ? { status: "verified", expected, actual }
        : truth === "unknown" ? { status: "unverified", expected, actual: "unknown" }
        : { status: "failed", expected, actual, detail: `${v.predicate.path} reads ${actual}, wanted ${expected}` };
    }

    // Perception-backed verification needs a sensor and an event loop; until
    // there is one, saying "unverified" is the honest answer.
    return { status: "unverified" };
  }

  private commit(effects: StateEffect[], source: "assumed" | "tool", confidence: number): void {
    for (const effect of effects) {
      this.opts.world.observe({
        path: effect.path,
        value: effect.set,
        source: effect.source ?? source,
        confidence: effect.confidence ?? confidence,
        // We just did this: whatever the world held about this path is now
        // history, not a competing claim.
        override: true,
      });
    }
  }
}

const OK = new Set<StepStatus>(["satisfied", "verified", "unverified", "skipped"]);
/** Statuses that end a plan: nothing after them can be built on. */
const STOPS = new Set<StepStatus>(["failed", "unsupported", "denied"]);

function satisfiedAlready(world: WorldModel, effects: StateEffect[]): boolean {
  return effects.every((e) => world.known(e.path) && Object.is(world.value(e.path), e.set));
}

function reasonFor(capability: Capability): string {
  const v = capability.verification;
  return v?.kind === "none" ? v.because : "nothing on this device can confirm it";
}

/** What a predicate asks for, in the words the outcome carries: `tv.volume = 13 ±8`, `tv.power ≠ off`. */
export function wanted(p: StatePredicate): string {
  if (p.equals !== undefined) return `${p.path} = ${String(p.equals)}${p.within !== undefined ? ` ±${p.within}` : ""}`;
  if (p.notEquals !== undefined) return `${p.path} ≠ ${String(p.notEquals)}`;
  if (p.oneOf !== undefined) return `${p.path} in [${p.oneOf.map(String).join(", ")}]`;
  if (p.gte !== undefined) return `${p.path} ≥ ${p.gte}`;
  if (p.lte !== undefined) return `${p.path} ≤ ${p.lte}`;
  return `${p.path} known`;
}

const TIMED_OUT = Symbol("timed out");

/** The promise's value, or `TIMED_OUT` once `ms` have passed — the promise itself is left to settle on its own. */
async function withinMs<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  try {
    return await Promise.race([p, limit]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
