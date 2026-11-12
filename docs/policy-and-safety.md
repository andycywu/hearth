# Policy and Safety

> An agent that can control a living room needs a safety model before it can
> control a living room — not after. The cost of adding it now is a small module;
> the cost of adding it later is every call site.

Implementation: [`packages/core/src/policy/`](../packages/core/src/policy/).
What a spoken sentence may reach at all — every capability, its allowlist, its
risk level and the read that verifies it — is one page:
[`intent-contract.md`](intent-contract.md), pinned to the catalogue by a test.

## Where it sits

```
Plan --> Policy check --> Permission check --> Execute --> Audit
```

Policy runs **twice**: once over the whole plan (so the user is asked once, about
what is actually going to happen), and once per step immediately before
execution (because the world may have changed since the plan was made).

## Risk levels

| Level | Meaning | Default | Examples |
|---|---|---|---|
| `low` | Reversible, and it does not take the screen away from anyone | allow | volume, mute, picture mode, navigation keys, playing something the user just asked for |
| `medium` | Privacy-relevant, disruptive, or not trivially reversible | ask | switching input, launching an app over active playback, camera access, microphone access, standby, IoT lights |
| `high` | Money, identity, or persistent account state | ask, always | purchase content, subscribe, account or profile changes, factory-adjacent settings |
| `critical` | Physical safety or security | deny by default; explicit, out-of-band grant only | door locks, garage, heating above a threshold, disabling a camera used for security |

Every `Capability` carries a `riskLevel`, so the level is a property of the
*capability*, not of a call site that might forget to check.

## The engine

```ts
interface PolicyEngine {
  check(request: PolicyRequest): PolicyDecision;
}

interface PolicyRequest {
  capability: Capability;
  args: Record<string, unknown>;
  world: WorldSnapshot;     // context: who is present, what time, what is playing
  actor: Actor;             // "user" | "agent" | "automation" | "remote"
  plan?: Plan;              // present for whole-plan checks
}

type PolicyDecision =
  | { effect: "allow" }
  | { effect: "ask"; prompt: string; risk: RiskLevel }
  | { effect: "deny"; reason: string; rule: string };   // reason is spoken to the user
```

Rules are evaluated in order and the **most restrictive wins**; a `deny` is never
overridden by a later `allow`. A denial always carries the rule id that produced
it, because "the agent refused and nobody can say why" is its own failure.

## Rule sources

| Source | Owner | Example |
|---|---|---|
| Built-in defaults | this repo | `critical` denied unless explicitly granted |
| Device policy | OEM / integrator | "this model has no camera consent flow — deny perception" |
| Parental control | account holder | kids profile: no purchases, no `medium`+ after 21:00, content rating cap |
| Privacy | user | camera off, microphone wake-word only, no cloud inference for perception |
| Enterprise | fleet admin | hotel or signage mode: no account changes, no input switching |
| Session | ad hoc | "don't ask me again this evening" — time-boxed, never permanent for `high` |

## Permission, distinct from policy

Policy asks *should this be allowed*. Permission asks *has this been granted*:
an OS-level grant (Android `RECORD_AUDIO`, camera consent), a signing privilege
(Tizen partner certificate for input switching), or an account entitlement.

Permission failures are a `Capability` concern — they surface as `unsupported`
and withdraw the capability. Policy failures are a *decision* and must be
explained to the user in their own language rather than reported as a fault.

## Perception, specifically

**Enforced (task 8)** by `PerceptionManager`
([`core/src/perception/manager.ts`](../packages/core/src/perception/manager.ts)),
at the boundary rather than by asking each source nicely — a source is precisely
the thing you cannot assume is well behaved, and "the vendor's CV library
promised" is not a privacy model:

1. **Nothing starts without a grant.** `start()` asks policy; `ask` needs a
   human, and with no confirmation handler the sensor does not start. The
   source's own `start()` is never called, so it is never handed the callback it
   would emit through.
2. **Raw data does not cross.** Every event is stripped to numbers, booleans and
   strings of 32 characters or fewer, and any key that reads like raw capture
   (`frame`, `buffer`, `dataUrl`, `samples`) or like personal identity
   (`transcript`, `face`, `embedding`, `name`) is dropped whatever its value. The
   second family matters more and is easier to miss: it arrives as
   innocent-looking short strings, and a transcript of what a family said in
   their living room is the worst thing this pipeline could carry into a prompt.
3. **Revocation is immediate.** `revoke()` drops the grant *before* calling
   `stop()`, so a source that ignores `stop()`, or stops slowly, has its events
   discarded from that moment. A time-boxed grant expires on the next event
   rather than on a timer, so a source that goes quiet costs nothing.
4. **Consent says what it senses.** The prompt names the sensors (`camera`,
   `microphone`), because "occupancy" does not tell a person a camera is
   involved.
5. **A live sensor is visibly live.** `perception:grant` is what a host wires its
   indicator to; the dev harness (`?perception=mock`) shows one.

`packages/perception-mock` proves the path with no camera and no CV model, and it
ships a *deliberately misbehaving* source — one that attaches a frame to every
event and ignores `stop()` — because a well-behaved source proves nothing about a
boundary.

Also standing:

- Recording is off by default and is not something a plan can turn on.
- `child_detected` may tighten policy (content rating, volume ceiling) but must
  never be used for advertising or profiling in this runtime.

## Audit

Every decision emits an event: capability, args (redacted by declared sensitivity),
decision, rule id, actor, timestamp, plan id. Hosts can persist it. This is what
makes "why did the TV do that?" answerable, and it is the same event stream the
`?diag` view already knows how to render.

## Relationship to the old confirm gate

**Done (M5).** Both paths — chat tool calls and plan steps — go through
`PolicyEngine`. `ToolSpec.confirm` survives as the model-facing flag, and the
*decision* comes from the capability's `riskLevel`:

```
policy.check(...) -> { effect: "ask" } -> the host's existing confirm handler
```

The 10-foot dialog, the CLI prompt and the "declined" tool result all keep
working. A tool outside the catalogue — a custom tool, a manifest skill — gets a
stand-in capability (`capabilityForTool`) rather than a free pass, because a
policy layer with a hole in it is not one.

One behaviour changed. With no confirm handler, a tool marked `confirm: true`
used to run anyway; now it is **declined**, because an agent with nobody to ask
should not take the screen away from whoever is watching. A host that genuinely
has no user — a bring-up script, a kiosk — says so with `unattended: true`.
Every host in this repo already supplies a handler, so nothing shipped changes.

### Asking by voice (2026-11-12)

On the Pi the handler used to be a `[y/N]` prompt, which a person at the
microphone cannot answer, so a spoken `medium` step was declined every time.
The CLI's handler now has three answers. `--yes` approves. A typed turn is
asked at the terminal. A **spoken** turn is declined on the spot and the reply
becomes the question; the next utterance, inside 30 seconds of the question
being heard, is read as the answer (`apps/cli/src/spoken-confirm.ts`).

The consent is as narrow as the question. A yes re-runs the sentence that asked
and approves the one request that was asked about — the same tool, the same
arguments; a re-run that wants anything else asks again. A no says nothing was
changed. Anything that is not wholly a yes or a no is a new sentence, and the
question is dropped rather than left to be answered by something said a minute
later about something else. The spoken-text gate is unchanged: the original
words are judged again on the re-run, so a yes cannot launder a mishearing.
What it cannot rule out is a recogniser writing "yes" for a sound that was not
one inside the window; the window is short and opens only after a question the
person just heard, and that is the whole of the defence.

## What a sentence can reach, and what the box holds

Written down 2026-11-10 for backlog item HEA-P0-07; each line names the test or
the code that keeps it true.

1. **One credential on the box.** A ModelPilot key, in `~/.config/hearth/env`,
   mode 0600, read by the user service through `EnvironmentFile=` and never
   printed, never on a command line, never in a unit file. `hearth setup`
   refuses to write anything while that file is group- or world-readable, and
   names a leftover provider key as something to delete and revoke
   (`apps/cli/src/setup.test.ts`).
2. **The voice path reaches only the capability catalogue.** No `hearth lab`,
   `hearth cec send`, `hearth stt` or shell verb is a tool; the files that
   define tools spawn nothing (`apps/cli/src/voice-reach.test.ts`), and every
   argument is validated against its schema and allowlist before an adapter is
   called ([`intent-contract.md`](intent-contract.md)).
3. **What is logged.** The recognised words at most — on the terminal, as
   `🎤 …` lines — and never audio: recordings stay in `/tmp` on the box and the
   replay tools do not upload them. `--quiet-transcripts` keeps the words out of
   the log too; the trace then says that something was heard, whether it was for
   us, and what came of it (`apps/cli/src/voice-loop.test.ts`).
4. **Network down.** The local skills — volume, mute, the television's power
   over CEC — act without ModelPilot; everything else is answered with the fact
   that nothing is configured to answer it (`apps/cli/src/no-modelpilot.ts`),
   and the ring shows the outcome. Measured in the room as V14 of
   `VOICE_TEST_PLAN.md`; not yet filled in.
5. **Least privilege.** The service is a user unit; the user is in `video` (CEC)
   and `audio` (the microphone and the ring's SPI through `spidev`), and in no
   other group for Hearth's sake. `hearth setup` reports the groups it finds.

## Non-goals

- Not a general RBAC system.
- Not content moderation (that is the provider's job).
- Not DRM or entitlement enforcement.
