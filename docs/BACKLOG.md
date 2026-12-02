# Backlog — a verified household and TV device agent

_Written 2026-11-10. Planning only: nothing here was implemented, run on the
Pi, or sent to a television to write it. Every status below was read from
source, tests, `CHANGELOG.md` and the dated reports, not from memory. Where the
evidence is a synthetic voice or a mock, it says so. If anything here disagrees
with [`STATUS.md`](STATUS.md), STATUS wins._

This document is the work list for October–November 2026 onwards. The software
roadmap's ten tasks ([`roadmap.md`](roadmap.md)) are done; the product plan's
milestones ([`PRODUCT_PLAN.md`](PRODUCT_PLAN.md)) still hold. What changed is
the framing: Hearth is a **household / device AI agent**, and the first device
it must get right is a living-room television driven by a Raspberry Pi 3B
beside it. The goal of the next two sprints is one thing — **a spoken command,
from a person, that changes the television and is read back as `verified`** —
and everything else is ordered by how much it helps that happen.

## Positioning, in the terms this backlog uses

- The Pi does the lightweight, local, always-on work: wake word, voice activity
  detection, audio capture, device control, safety, timeouts.
- Recognition, speech synthesis, language understanding and any vision go
  through **ModelPilot** or another explicitly configured service. The Pi holds a
  ModelPilot credential and never a provider's key.
- Languages: Traditional Chinese, English, and the mixed sentences a household
  actually says — 「切到 HDMI 3」, 「幫我開 Netflix」, 「音量調大」, "switch to
  HDMI 1".
- A command that was *sent* is not a command that *worked*. Every action ends in
  `verified / unverified / unsupported / failed`, from a read-back, never from
  the answer's own words.

### Who owns what

| Hearth owns | ModelPilot owns |
|---|---|
| Device state (the World Model, the Device Graph) | Model execution |
| Device action policy (risk levels, allowlists, the confirm gate) | Provider selection and fallback |
| Local control (CEC, the private TV module, the Linux adapter) | STT / TTS routing |
| Device verification (read-back, the four outcomes) | Execution cost metadata |
| Household privacy (what leaves the box, what is logged) | Keys to the providers |

Device state does not move into ModelPilot. ModelPilot's planner proposes;
Hearth's graph validates and Hearth's read-back has the last word
([ADR-0004](adr/0004-modelpilot-boundary.md)).

## 1. Verified implementation inventory

Legend: **DONE** — built, tested, and exercised against the real counterpart it
is for. **PARTIAL** — built and tested, but the evidence is a mock, a file or a
synthetic voice, or a named piece is missing. **MISSING** — not built.
**BLOCKED** — cannot proceed without something this repository does not have.

| Capability | State | Evidence, and what is still not shown |
|---|---|---|
| Raspberry Pi deployment (`tools/install.sh`, `hearth setup`, `hearth report`, boot service) | PARTIAL | Install and setup verified on the Pi 3B 2026-10-15/16; a clean-clone run 2026-10-19. The boot service once started before the audio stack and lost volume (fixed 2026-10-19); nothing has confirmed it survives a reboot (V16). |
| Wake word on the box (`--wake-detector kws`, sherpa-onnx keyword spotter) | PARTIAL | Built 2026-10-19; synthetic voice: "hearth" 3/3, near-misses 0/4; replay 2026-11-04: woke 10/10 on synthetic clips. English and Chinese words (`hearth`, `小爐小爐`). **No person has been heard.** False-accept and miss rates unmeasured (V4, V12). |
| Voice activity detection | PARTIAL | Energy VAD in `packages/edge-voice` with a hangover; a silence gate (rms < 0.01) before any transcription in `adapter-linux/src/voice.ts`; 60 s capture timeout. Threshold untested against a real room (V1). |
| Microphone capture and playback (ReSpeaker 4-Mic, PipeWire) | PARTIAL | `arecord` capture and `pw-play` playback verified on the Pi. Learned: `aplay` to ALSA default is "No such device" there; the television lowers its own volume when the Pi's HDMI audio plays for more than ~3 s (reproduced with espeak-ng alone). No echo cancellation. |
| Speech-to-text, on the box (`hearth stt`, bilingual streaming zipformer) | PARTIAL, not the product | Measured on clean power 2026-10-12: RTF 0.43–0.48, ~115 MB resident. Replay 2026-11-04: 4/10 commands verified, "小聲一點" → "小声鼎鼎", "HDMI 3" → "H". Kept as a fallback only. |
| Speech-to-text and text-to-speech through ModelPilot (`--asr modelpilot`, `--tts modelpilot`) | BLOCKED on ModelPilot | Hearth's side built 2026-11-04 against `tools/mock-modelpilot-server.mjs`, which says at the top it is a request, not a description. Reads a 0..1 `confidence` from `verbose_json`; asks for WAV; espeak-ng on any failure. ModelPilot does not serve the two endpoints yet. 8 s request timeout; no retry on the speech path. |
| Spoken-text gate (`apps/cli/src/spoken-guess.ts`) | DONE for its scope | A sentence from a microphone changes the room only if a local skill matched it or the recogniser's confidence ≥ 0.8; reads are never refused; typed input untouched. The 0.8 bar is a guess until a hosted recogniser is measured on real speech. |
| Speech output (espeak-ng, `--stream-speech`) | PARTIAL | espeak-ng works and is robotic by construction; neural TTS on the Pi measured too slow (Piper RTF 1.7–2.9, Kokoro 14–15). `--stream-speech` built, off by default, judged by nobody's ear (V9). ModelPilot TTS first-audio latency unmeasured from the Pi. |
| ModelPilot client (chat, planning, tool loop, SSE) | DONE | `hearth modelpilot check` from the Pi 2026-10-16: 20/20, median 3.6 s plain / 2.9 s streamed. 8 s timeout, `429` typed as `rate_limited`, candidate fallback exercised against a mock. Claude and Gemini streaming are `422` server-side. |
| Intent → action contract (capability catalogue, tools as projections, `validateArgs`, risk levels, five planner rejections) | DONE | `core/src/capabilities`, `core/src/tools/registry.ts`, `core/src/planner/llm-planner.ts`, `core/src/policy`. Not yet written down as one allowlist a reviewer can read; application launch on the television has no provider from the Pi. |
| TV control from the Pi — HDMI-CEC | PARTIAL | Discovery verified on two real buses (HKC Tizen 2026-09-16, Titan OS MT9620 2026-10-05); TV power on/off by text with read-back. `verified` for a *second* device's power still needs a second device on the bus. Input switching over CEC (`<Active Source>`) is built and mock-tested, not run on a set. |
| TV control from the Pi — network module (`--tv-module`) | PARTIAL, private | Input, volume, mute and three screen layouts verified with the owner watching, 2026-11-04, on one development set. The module lives outside this repository by design (CLAUDE.md "Boundaries"). No retail set has it. |
| TV control from the Pi — IR / ADB | MISSING | No IR blaster path exists. ADB exists only for the on-TV Android host, not from the Pi. |
| Device verification (read-back, four outcomes) | DONE in core | `PlanExecutor.verify`: an `assumed` or `inferred` fact never verifies; a read that did not answer is `unverified`, not `failed`; the replay judges from a reading, never from the answer. **Missing:** an explicit verification timeout, an `unknown` outcome distinct from `unverified`, screenshots, a human-intervention path beyond "ask again". |
| Device state (World Model, Device Graph, decay, persistence) | DONE | Verified on the Android TV emulator; CEC discovery populates it on the Pi. No persistence across reboots on the Pi has been checked. |
| Planner / executor separation | DONE in core, one caveat | Deterministic planner first, model proposes only, executor never calls a model. **Caveat:** when no plan matches, `pursueIntent` falls through to chat, where the model drives tools turn by turn — that is a model in the control loop, gated by policy and the spoken-text gate but not by a plan. |
| Virtual television | PARTIAL | The in-memory adapter (`packages/acceptance/src/mocks.ts`), a CEC mock bus that misbehaves like hardware, four P0 scenarios headless, six-target plan acceptance. No deterministic scenario set with delays, no-signal or recovery. |
| Benchmarks | PARTIAL | `bench/voice/commands.json` (10 commands) with record / synth / replay tools; `hearth stt bench`; `pnpm bench` for the agent loop and planning cost. No repeated runs, no P95, no cost per verified task, no TTS comparison. |
| Security (0600 env file, no key on a command line, policy gate, no shell from voice) | PARTIAL | Since 2026-11-10 the only key a box may hold is ModelPilot's (`MODELPILOT_*` in `~/.config/hearth/env`; `--llm`, `--asr openai|<url>`, `TV_AGENT_API_KEY` removed, and `hearth setup` names a leftover provider key); the TV module is never handed the key on a command line; the tool set is a fixed catalogue. **Unreviewed:** what the terminal log contains (transcripts), and a written statement of behaviour when the network is down. |
| Tests, logs | DONE | 1320 tests across 19 packages, CI green. Logs are the terminal; there is no structured log or trajectory record. |
| **A person's spoken command, end to end** | **MISSING** | Nobody has been heard. Files, synthetic voices and a scripted microphone only. [`VOICE_TEST_PLAN.md`](VOICE_TEST_PLAN.md) V1–V16 is the list. |

## 2. P0 — a working voice-to-TV pipeline

The fields are the same on every item: status · priority · scope / out of scope
· dependencies · acceptance · test plan · size · hardware · security and privacy
· definition of done. Size: S ≤ 1 day, M 2–3 days, L a week, XL more.

### HEA-P0-01 — Wake word and voice activity detection

- **Status:** PARTIAL. Detector, VAD, silence gate and capture timeout exist; no person has been heard and no rate has been measured. **2026-11-10:** the probe half is done — `detectVoice` records a 1 s frame and a listed card that returns no audio is reported with the kernel's reason in `hearth report`, `hearth setup` and the platform probe. **Afternoon:** V1 and V4 measured with the owner (see `VOICE_TEST_PLAN.md`); the first live wake and recognition from a person; `--mic-gain` and `--vad-threshold` exist because the spotter could not hear the owner at the HAT's boot-time gain and the detector could not hear silence at a higher one. **2026-11-30:** `kws` is the code's default wherever its model is installed. Open: V11, V12 and the rates.
- **Priority:** P0.
- **Scope:** the voice probe proves capture with one short frame and reports `unsupported` with the kernel's reason when it cannot (found 2026-11-10: a dead codec passed as `advertised`). `--wake-detector kws` becomes the default when its model is present, so no audio leaves the box before the word is heard. Measure false accepts and misses with a person at 1 m and 3 m, with the television silent and playing (V4, V11, V12). Tune the silence threshold from a real room (V1). Capture ends on silence or a bounded timeout, and says which. **Out of scope:** echo cancellation, barge-in, a custom-trained keyword model.
- **Dependencies:** a person at the Pi; `vcgencmd get_throttled` must read `0x0` before any timing is trusted (it was `0x50000` once; the cable).
- **Acceptance:** wake ≥ 9/10 at 1 m for one speaker per language; 0 false accepts in a 30-minute quiet room and ≤ 1 in 30 minutes of television; every dropped capture is reported with its reason (`silence`, `timeout`); no transcription request is made before a wake in `kws` mode (asserted by a test on the pipeline, and by watching the request log on the Pi).
- **Test plan:** unit — pipeline sends nothing to the transcriber before a wake event; replay — `tools/voice-replay.mjs` with recorded human clips; manual — V1, V4, V11, V12 filled into the results table.
- **Size:** M.
- **Hardware:** Pi 3B, ReSpeaker 4-Mic, the television, a person.
- **Security / privacy:** recordings stay on the box; the test plan says so and the tools do not upload. Rates are recorded, not audio.
- **Done when:** the results table in `VOICE_TEST_PLAN.md` has V1, V4, V11 and V12 filled in by a person, the default detector is `kws`, and a CHANGELOG entry says what the rates were.

### HEA-P0-02 — ModelPilot speech integration

- **Status:** PARTIAL (was BLOCKED). **2026-11-10:** both endpoints are live and the Pi uses them (`--asr modelpilot --tts modelpilot`); `verbose_json` carries a confidence. **2026-11-12:** ten synthetic clips replayed through the hosted recogniser, every one acted on correctly at least once across three runs — and the confidence (0.59–0.85) did not tell a right transcript from a wrong one. **2026-11-13:** the speech route refuses a pace and refuses Chinese with this box's key (`403 audio_provider_not_allowed`); the box retries without a pace and falls to espeak-ng otherwise; the routing is ModelPilot's to fix. **2026-11-30:** both routes retry once on unreachable/5xx (never 429), recognition is bounded at 30 s, and `hearth modelpilot check` has three speech rows. MISSING: error rates on real recordings, and everything in `modelpilot-session-language.md` that is ModelPilot's.
- **Priority:** P0.
- **Scope:** when the endpoints land, make the mock match what shipped, add two rows to `hearth modelpilot check`, and measure from the Pi: recognition error rate on the ten recorded commands in Chinese, English and mixed; speech first-byte latency. Add a bounded retry (one, on `unreachable` and `5xx`, never on `429`) to the speech path to match the chat path. On any failure, recognition says so and speech falls to espeak-ng, as now. Streaming speech where the service offers it; otherwise WAV, as now. **Out of scope:** choosing providers (ModelPilot's), training a wake word, a LAN whisper server (superseded by this item).
- **Dependencies:** ModelPilot ships the endpoints and a `confidence`; HEA-P0-01 for clean recordings to measure against.
- **Acceptance:** `hearth modelpilot check` passes both rows against the hosted service; a recogniser error rate is recorded per language on real recordings; the Pi's env file holds only a ModelPilot key; a `confidence` the service did not send is never invented (already tested, keep it).
- **Test plan:** unit — timeout, retry-once, `429` not retried, non-WAV body refused, no agent key in any request; integration — the check against the hosted service; manual — V3 (hosted) and V13.
- **Size:** M once unblocked.
- **Hardware:** Pi 3B with network.
- **Security / privacy:** audio leaves the box only after a wake, only to ModelPilot, only over the configured URL. Transcripts are not logged beyond the terminal until HEA-P0-07 says what safe logging is.
- **Done when:** both check rows are green against the hosted service, the error rate and latency numbers are in `modelpilot-integration.md`, and the mock no longer calls itself a request.

### HEA-P0-03 — Voice experience

- **Status:** PARTIAL. espeak-ng answers; ModelPilot's voice answers in English (heard by the owner 2026-11-10; Chinese is refused by the service as of 2026-11-13, see P0-02); `--tts-speed` exists and slows espeak-ng, and the service's voice only when the service takes a pace. MISSING: fixed-reply clips, latency numbers, a failed playback as a failed step.
- **Priority:** P0.
- **Scope:** voice and speed configurable (`config.json`, `hearth setup`); first-audio latency measured from the Pi for espeak-ng and ModelPilot TTS, typed and spoken; playback failure reported as a failed step, not silence; pre-recorded clips for the ~20 fixed replies so a device command answers in under a second offline. Document the two hardware findings — the television lowering its volume during long HDMI audio, and ReSpeaker output through PipeWire — and decide whether replies route to the Pi's own speaker or the set. **Do not assume a TTS voice speaks Chinese** until a sample has been listened to through Hearth. **Out of scope:** a persistent audio player (removes the per-sentence gap; P1), custom voices.
- **Dependencies:** HEA-P0-02 for natural speech; a listener.
- **Acceptance:** speech end → first sound ≤ 1.5 s for a fixed reply and measured (not promised) for a composed one; a failed playback shows in the turn as `failed` with the reason; a Chinese and an English fixed reply have been heard and approved by the owner.
- **Test plan:** unit — fixed-reply lookup, failure surfaced, voice/speed from config; manual — V5, V7, V9.
- **Size:** M.
- **Hardware:** Pi 3B, ReSpeaker, the television.
- **Security / privacy:** none beyond P0-02.
- **Done when:** latency numbers are in `avatar-and-voice.md`, the clips exist and are used, and V5/V7/V9 are filled in.

### HEA-P0-04 — Intent and action contract

- **Status:** DONE 2026-11-10 — `docs/intent-contract.md`, pinned by `intent-contract.test.ts` (core) and `voice-reach.test.ts` (CLI); `policy-and-safety.md` links it.
- **Priority:** P0.
- **Scope:** one page listing the device actions a spoken sentence may cause — power, input, volume, mute, application launch, status — each with its schema, risk level, the read that verifies it and the allowlist of values (input names, the set of launchable apps). The spoken-text gate's bar (0.8) and the skill patterns are part of it. Application launch on the television from the Pi needs a provider (the TV module; CEC cannot do it); until one exists it is `unsupported` and the document says so. **Out of scope:** new capabilities; free-form shell or key sequences from voice.
- **Dependencies:** none.
- **Acceptance:** every capability in `tv-capabilities.ts` that voice can reach appears on the page with its validator and verifier; a test pins that the catalogue and the page agree (ids only); an argument outside the allowlist is rejected before the adapter is called (already tested; keep it).
- **Test plan:** unit — catalogue ↔ document id parity; existing `validateArgs` and planner rejection tests.
- **Size:** S.
- **Hardware:** none.
- **Security / privacy:** this is the allowlist. Anything not on it is not reachable by voice.
- **Done when:** `docs/intent-contract.md` exists, the parity test passes, and `policy-and-safety.md` links it.

### HEA-P0-05 — TV device adapter from the Pi

- **Status:** PARTIAL. CEC power and discovery real; input over CEC mock-only; the private network module drives one development set; no IR, no ADB. **2026-11-13:** every call into a television module is bounded (6 s a command, 15 s to connect); a module that never answers is a `failed` step that names the call, not a held turn. **2026-11-19:** `hearth report` names who performs each action — the module, CEC, the box itself, or nothing with the probe's reason. **2026-11-30:** a stop ends the turn in progress safely — the step in flight is finished and read back, nothing further is sent. **2026-12-01:** seen on the Pi — the step verified and read back, speech cut, exit 264 ms after the signal. MISSING: the CEC input switch on a real set; a person hearing the cut.
- **Priority:** P0.
- **Scope:** capability detection at start (which of CEC, the module, nothing, can do each action) reported in `hearth report`; a command timeout per action (CEC already has one per `cec-ctl` call; the module needs one); a retry limit (the executor's fallback list is the mechanism — pin it to at most one retry per route); a safe stop that cancels an in-flight action when the voice loop is interrupted; `unsupported` for anything no provider offers. Try the CEC input switch on a real set. **Out of scope:** IR (no hardware), ADB from the Pi (the development set is driven by the module), a retail Titan or Tizen set over the network (private, and not yet possible).
- **Dependencies:** the television on the bench; the private module for the development set.
- **Acceptance:** `hearth report` names the provider per action or says none; a module that never answers produces `failed: timeout` within the bound, not a hang; a CEC `<Active Source>` to the Pi's own port is watched to switch the picture or recorded as not working on this set.
- **Test plan:** unit — timeout and retry bounds with an injected `Runner` and a stalling fake module; manual — one CEC input switch on the Titan set, written into its report.
- **Size:** M.
- **Hardware:** Pi 3B on HDMI 4 of the Titan OS set.
- **Security / privacy:** the module is loaded from a path the owner configured; it is handed the environment, never the key on a command line; nothing it learns about the set is committed here.
- **Done when:** timeouts and retry bounds are tested, the report shows providers, and one real input switch over CEC is recorded either way.

### HEA-P0-06 — Device verification

- **Status:** DONE for read-back verification; **2026-11-10:** the timeout (`verifyTimeoutMs`, default 8 s → `unverified: timed out`), `expected` / `actual` on every read-back step and the `actual: unknown` outcome are in and tested (`executor.test.ts`), and the step line prints them. **2026-11-12:** a read-back that disagreed is no longer re-sent and the summary asks "Shall I try again?". A spoken turn now ends on the question and the next utterance answers it (`spoken-confirm.ts`): a yes approves the one request that was asked about, a no changes nothing, anything else drops the question. Run on the Pi against the set the same day: asked, answered "Yes", HDMI 3 read back; asked in Chinese, answered 不要, nothing changed.
- **Priority:** P0.
- **Scope:** a verification timeout per step (a read that takes longer than the bound is `unverified: timed out`, never `failed`); expected-versus-actual recorded on every verified or failed step (the predicate, the value read, the value wanted); an explicit `unknown` detail when the device cannot be read at all, distinct from "read, and it did not match"; when the outcome is `failed` or `unknown` on a state-changing step, the turn says so and asks the person whether to try again — never a silent retry on a television someone is watching. Screenshot or system-state verification for the development set goes to the private module (it is the only thing that can read the set's screen). **Out of scope:** camera-based verification (P2).
- **Dependencies:** HEA-P0-05 for the module's reads.
- **Acceptance:** a stalled read yields `unverified` with `timed out` inside the bound; every step result carries `expected` and `actual`; the replay tool prints them; a `failed` state change produces a spoken question, not a second attempt.
- **Test plan:** unit — executor against a stalling reader, a wrong-value reader, an absent reader; replay — the ten commands print expected/actual.
- **Size:** M.
- **Hardware:** none for the core; the Titan set for the replay.
- **Security / privacy:** expected/actual are device values, not audio.
- **Done when:** the executor tests pass, `planner/report.ts` renders the new fields, and one replay run on the set shows them.

### HEA-P0-07 — Security and reliability

- **Status:** PARTIAL. Credentials and the policy gate are in place. **2026-11-10:** written down in `policy-and-safety.md` ("What a sentence can reach, and what the box holds"); (1) the env-file mode is refused by `hearth setup` when not `0600`, (2) the no-shell-from-voice boundary is pinned by `voice-reach.test.ts`, (3) `--quiet-transcripts` exists and is tested, (5) is stated. Open: (4) the network-down run in the room (V14).
- **Priority:** P0.
- **Scope:** write down and test: (1) the only credential on the box is a ModelPilot key in a 0600 file, read by the launcher and never printed; (2) the voice path reaches only the capability catalogue — no `hearth lab`, `hearth cec` or shell verb is reachable from a sentence, pinned by a test; (3) what is logged — the recognised words at most, never audio, and a `--quiet-transcripts` option that logs only outcomes; (4) network down: local skills still act (volume, mute, power over CEC), everything else says "I cannot reach ModelPilot" in the reply and the ring; (5) the service's least privilege (user unit, `video` and `audio` groups only). **Out of scope:** a full threat model (see `SECURITY_REVIEW.md`), encryption at rest on the SD card.
- **Dependencies:** none.
- **Acceptance:** a test proves no voice-reachable tool runs a subprocess with sentence-derived arguments; a network-down run on the Pi changes the volume by a local skill and declines a question with a spoken reason; the env file's mode is checked by `hearth setup` and refused if group- or world-readable.
- **Test plan:** unit — tool catalogue scan, env-mode check, quiet-transcripts; manual — V14 with the network unplugged.
- **Size:** S–M.
- **Hardware:** Pi 3B.
- **Security / privacy:** this item is the statement of it; `policy-and-safety.md` gets a section.
- **Done when:** the section exists, the tests pass, and V14 is filled in.

## 3. P1 — a verified device agent

### HEA-P1-01 — Virtual television simulator

- **Status:** DONE in the repo, 2026-12-01. `apps/cli/src/sim-tv.ts` (the set, with faults), `sim-scenarios.ts` (47 scenarios in ten families, each pinning an outcome by name, about 3 s in `pnpm test`), `tools/voice-replay.mjs --tv sim`. One scenario pins a limit rather than a success: nothing wakes the set without CEC — true of a room whose only way to the set is a module, and not something software lifts. The other, a port with no signal that could not be read, was lifted on 2026-12-02: a set may now say whether an input carries a picture (`SystemControl.hasSignal`, optional), and a verified switch to a dead port says so — on the simulated set and, the same day, on the real one. A third — an application that is not installed fell through to conversation — was lifted on 2026-12-02 after a model launched the nearest name on the real set: the box now says it has no such application. Three limits found the same day were lifted: a question about the set is answered from a read, the module's standby is `tv.power.off` (unverified — nothing reads power through a module), and opening an application is a plan read back against the application in front. NOT DONE: the replay against the simulator has not been run (it needs recordings); no-signal stays a limit until the HAL can read it.
- **Priority:** P1.
- **Scope:** a deterministic `SimulatedTv` behind the HAL with at least 20 scripted scenarios: power on/off/standby, HDMI 1–4 switching, app launch success and failure, volume up/down/absolute at the limits, mute toggles, no-signal on a port, delayed responses (200 ms, 2 s, past the timeout), a write that is acknowledged and does nothing, a read that lies once then tells the truth, a device that drops off the bus and returns. Each scenario names the expected outcome. The replay tool runs against it with no hardware. **Out of scope:** a physics or vision model of the room; a world model trained on the simulator.
- **Dependencies:** HEA-P0-06 (the outcome vocabulary it asserts).
- **Acceptance:** all 20 scenarios run in `pnpm test` in under 10 s; every one pins an outcome by name; the four P0 scenarios and the ten benchmark commands run against it.
- **Test plan:** it is a test plan — one test file per behaviour family.
- **Size:** L.
- **Hardware:** none. That is the point.
- **Security / privacy:** none.
- **Done when:** `packages/acceptance` (or a new `packages/sim-tv`) has the scenarios and the replay has a `--tv sim` flag.

### HEA-P1-02 — Planner / controller / verifier separation

- **Status:** DONE in core with one caveat: the chat fallback lets the model drive tools without a plan.
- **Priority:** P1.
- **Scope:** name the three roles in `agent-planner.md` against the code (`GoalPlanner` / `createLlmPlanner`, `PlanExecutor`, `verify`); a deterministic per-step timeout and a per-turn budget in the executor; decide and document what the chat fallback may do to a device — proposal: a model turn may *read* freely and may *write* only through a plan it proposes and the graph validates, so no model is ever in the loop that waits on a device. **Out of scope:** removing the chat path.
- **Dependencies:** HEA-P0-06.
- **Acceptance:** a test shows a chat turn cannot execute a state-changing tool directly; a step past its timeout is `unverified: timed out` and the turn stops.
- **Test plan:** unit on the agent's chat path and the executor.
- **Size:** M.
- **Hardware:** none.
- **Security / privacy:** narrows what a model can do.
- **Done when:** the document and tests exist and the caveat in section 1 is gone.

### HEA-P1-03 — Device trajectory recording

- **Status:** PARTIAL. **2026-11-19:** each turn is appended to `~/.local/state/hearth/turns.jsonl` with its steps, outcomes, expected/actual and five stage timings; `hearth turns` summarises (median, p95), `--forget` deletes, `--no-turn-log` keeps none; never audio, words omitted under `--quiet-transcripts`, two files of 1 MB at most. **2026-12-01:** each line also holds the room as the box believed it before the turn and the facts the turn changed, who planned and the cost ModelPilot reported, and the wake → end-of-speech interval; `hearth report` carries the record as counts and times. MISSING: token counts and the cost of a conversation turn (neither is reported to the box); the new fields seen in a record written on the Pi. Written on the Pi the same day: eight turns, recognition median 5.3 s against 0.25 s for everything after it.
- **Priority:** P1.
- **Scope:** an append-only local record per turn: initial state (world summary), goal, each action, observation, next state, verification outcome with expected/actual, latency per stage (wake → end of speech → transcript → plan → action → read-back → first sound), and cost (planning tokens, ModelPilot cost metadata when present). Stored under `~/.local/state/hearth/`, rotated, readable by `hearth report`. **Never** raw audio or video; the recognised words only if `--quiet-transcripts` is off. **Out of scope:** uploading anything (M3's `--submit` is a separate, opt-in decision).
- **Dependencies:** HEA-P0-06 (fields), HEA-P1-02 (stage boundaries).
- **Acceptance:** a replay of ten commands produces ten records with every field; a record never contains a WAV, a frame or a key; `hearth report` summarises them.
- **Test plan:** unit on the recorder with an injected clock and store; a leaky-source style test that tries to attach audio and is refused.
- **Size:** M.
- **Hardware:** none to build; the Pi to confirm the write path.
- **Security / privacy:** this is the household's data. Local, rotated, deletable with one command, documented in `service-metrics.md`.
- **Done when:** records exist on the Pi after a replay and the privacy statement is in the docs.

### HEA-P1-04 — Device task benchmark

- **Status:** PARTIAL. Ten commands and a replay tool exist; four runs with synthetic voices (2026-11-04: 4/10 on the on-box recogniser; 2026-11-12 through ModelPilot: 4/10, 7/10, then the four that had failed 4/4). No second speaker, no P95 on the set. **2026-12-01:** the simulator half is in CI — the ten commands as their words, five repetitions, against the simulated set (`apps/cli/src/sim-bench.ts`, `bench/voice/sim-baseline.md`): 50 of 50 verified with no model (40 until the two status questions were answered from a read, the same day), and the eight that change the set each recovered after an unreachable set. A drop fails `pnpm test`. MISSING: the same on the set with two speakers, and cost per verified task.
- **Priority:** P1.
- **Scope:** the ten commands (power, three inputs, volume up/down/absolute, mute/unmute, status) recorded by at least two people in zh, en and mixed; five repetitions each per run; report verified success rate, P95 speech-end → action and speech-end → first sound, recovery rate after an injected failure, and cost per verified task from ModelPilot's metadata. Run against the simulator in CI and against the set by hand. **Out of scope:** comparing televisions (M2 and the matrix do that).
- **Dependencies:** HEA-P0-02 (the recogniser being measured), HEA-P1-01, HEA-P1-03.
- **Acceptance:** a benchmark report in `bench/voice/` with the numbers above and the date, device and power state it was taken in; a CI run on the simulator that fails if the verified rate drops.
- **Test plan:** the benchmark is the test; CI runs the simulator half.
- **Size:** M.
- **Hardware:** Pi 3B, the set, two speakers.
- **Security / privacy:** recordings stay on the box; the report carries rates and latencies only.
- **Done when:** the first dated report exists and CI guards the simulator number.

### HEA-P1-05 — Audio quality benchmark

- **Status:** MISSING in the repo. The owner has listened to MeloTTS samples outside it; Piper and Kokoro were timed on the Pi.
- **Priority:** P1.
- **Scope:** for espeak-ng, ModelPilot's TTS backends and any LAN server: Chinese pronunciation, mixed-language sentences, naturalness (a listening score from two people), first-audio latency from the Pi, CPU and memory on the Pi, and playback quality through the ReSpeaker versus through the television's HDMI input — so a bad result can be blamed on the model or the speaker, not both. **Out of scope:** training or fine-tuning a voice.
- **Dependencies:** HEA-P0-02, HEA-P0-03.
- **Acceptance:** a table in `avatar-and-voice.md` with one row per backend and one column per criterion, dated, with the speaker path named.
- **Test plan:** manual listening with a fixed sentence set (`bench/voice/tts-sentences.json`, to be written).
- **Size:** S–M.
- **Hardware:** Pi 3B, ReSpeaker, the television, two listeners.
- **Security / privacy:** the sentences are fixed text, not household speech.
- **Done when:** the table exists and the default TTS is chosen from it.

## 4. P2 — research, recorded and not started

None of these starts until a P0 item needs it. No robotics framework and no
large world model enters this repository without a device-control need that
the simulator and benchmark have shown.

| Item | Why it is parked |
|---|---|
| Full-duplex conversation and barge-in | Needs echo cancellation first; the Pi 3B has not been measured running AEC beside the recogniser. |
| Pipecat-style voice orchestration | Would replace `voice-loop.ts`; nothing it offers is on the P0 critical path. |
| Camera-based television state recognition | The perception boundary exists (`core/src/perception`); a camera on the set is a privacy decision the household makes, not a default. |
| An Android phone as an optional vision node | Same boundary; useful for verifying a set with no read-back. |
| World-model-inspired simulation | HEA-P1-01's scripted simulator comes first; a learned one needs trajectories (HEA-P1-03) that do not yet exist. |
| Multi-device household automation (Matter, Home Assistant) | Roadmap P2; waits on M2's second CEC device. |
| Privacy-preserving household trajectory datasets | Only after HEA-P1-03 shows what a record contains and the household has a one-command delete. |

## 5. ModelPilot integration dependencies

What this backlog needs from ModelPilot, in the order it blocks work. Hearth
does not change ModelPilot's repository; these are requests.

1. `POST /v1/audio/transcriptions` with `verbose_json` carrying a 0..1
   `confidence`, zh / en / mixed. Blocks HEA-P0-02, and through it P0-01's
   accuracy numbers, P0-03 and P1-04.
2. `POST /v1/audio/speech` returning WAV (streaming later), with a Chinese and
   an English voice that have been listened to. Blocks HEA-P0-03 and P1-05.
3. Execution cost metadata on speech calls, as on chat calls. Needed by
   HEA-P1-03 and P1-04 for cost per verified task.
4. Streaming for `claude-sonnet` and `gemini-flash` (today `422`). Not blocking;
   latency only.
5. Per-device keys and quota. The shipping blocker named in `STATUS.md`; not
   needed for one household on the bench.

## 6. The next two sprints

Sized for one maintainer at roughly ten hours a week, two weeks each.

**Sprint 1 (2026-11-10 → 2026-11-23) — a person is heard.**

| Item | What ships |
|---|---|
| HEA-P0-01 | `kws` default; V1, V4, V11, V12 filled in by the owner; dropped-capture reasons |
| HEA-P0-04 | `docs/intent-contract.md` and the parity test |
| HEA-P0-07 | the no-shell-from-voice test, env-mode check, network-down behaviour written and tried (V14) |
| HEA-P0-06 (half) | verification timeout and expected/actual on step results |
| HEA-P0-02 (if unblocked) | mock made to match, two check rows, first error rate on real recordings |

Exit: at least one spoken command from a person, in Chinese or English, changes
the television and is read back `verified`, recorded as a dated note in the
Titan set's report. If P0-02 is still blocked, the recogniser for that command
is the on-box fallback and the note says so.

**Sprint 2 (2026-11-24 → 2026-12-07) — it is measured.**

| Item | What ships |
|---|---|
| HEA-P0-02 | hosted recogniser and speech measured from the Pi |
| HEA-P0-03 | fixed-reply clips, first-audio latency numbers, V5/V7/V9 |
| HEA-P0-05 | provider detection in `hearth report`, module timeout, one real CEC input switch |
| HEA-P0-06 (rest) | the ask-back on `failed`, replay prints expected/actual |
| HEA-P1-01 (start) | the simulator skeleton and the first ten scenarios |

Exit: a benchmark run of the ten commands by a person, verified rate and P95
in `bench/voice/`, and the simulator running the same commands in CI.

## 7. Hardware and software risks

- **A dead microphone passes the probe.** On 2026-11-10 the ReSpeaker's codec
  failed every I²C register read from boot and `arecord` returned no audio, and
  `hearth report` still printed `voice ✅ advertised — arecord (capture)` (fixed the same day: the probe records a frame). The
  probe looks for a card, not for a frame. HEA-P0-01 gains: the voice probe
  captures one short frame (or asks the pipeline to) and reports `unsupported`
  with the kernel's reason when it cannot; the ring and the television say so.
- **The development set's debugging port is not always open.** It was open
  2026-11-04 and closed 2026-11-10 with the set on; until what opens it is
  understood (private notes), every `--tv-module` run starts with a check and a
  plain message, and the replay needs a CEC-only mode for the commands CEC can
  verify (power, and input if the set honours `<Active Source>`).
- **Nobody has been heard.** Every voice number is from a file or a robot. The
  first human run may invalidate the silence threshold, the wake word's
  spelling, and the 0.8 confidence bar at once. Mitigation: Sprint 1 does
  nothing else first.
- **The Pi 3B's supply.** Under-voltage made the recogniser twice as slow once.
  Every measurement must record `get_throttled` before and after.
- **The television turns itself down** while the Pi plays audio over HDMI for
  more than ~3 s. Any spoken reply longer than that is a volume change. Until
  the cause is found, long replies go to the Pi's speaker or are shortened.
- **ModelPilot's speech endpoints do not exist yet.** P0-02, P0-03 and P1-04
  are measured against a mock until they do; the backlog does not pretend
  otherwise.
- **The only network-controllable set is a development build** behind a private
  module. Nothing learned there transfers to a retail set, and nothing from it
  may be committed here.
- **CEC input switching is unproven on a real set** and advertised more often
  than it works. If the Titan set ignores `<Active Source>`, input switching from
  the Pi is module-only.
- **The chat fallback** lets a model drive tools turn by turn. The spoken-text
  gate and policy bound it, but a plan does not. HEA-P1-02 closes this.
- **One maintainer, ten hours a week.** Two sprints is roughly forty hours; the
  P0 list above is more than that. Anything not in section 6 slips, and the
  order in section 6 is the order to slip it in.

## 8. Test and acceptance plan

Three layers, in the order they are trusted least to most.

1. **Unit, in `pnpm test`.** Every bound (timeout, retry, confidence bar,
   allowlist) has a test with an injected `Runner`, clock or fake service. No
   test spawns a real tool or touches the network. New fixtures are recorded
   from real output, as `voice.test.ts` and `host.test.ts` do.
2. **Simulator, in CI (from HEA-P1-01).** The ten benchmark commands and the
   twenty scenarios run headless; the verified rate is a CI assertion.
3. **The room, by hand.** `VOICE_TEST_PLAN.md` V1–V16 by a person, the ten
   commands by two people, written into the results table and the device
   report with the date and the power state. A number from the room is the
   only one that gets the word *verified* in `STATUS.md`.

Acceptance for the backlog as a whole, restating the one rule: every action a
person speaks ends in one of four words, the word comes from a read-back, and
`unverified` is never written up as success.

## 9. Files this planning pass touched

Documentation only. No code, no configuration on the Pi, nothing sent to a
television, nothing pushed.

- `docs/BACKLOG.md` — this file, new.
- `docs/roadmap.md` — a section pointing here and restating the November framing.
- `docs/PRODUCT_PLAN.md` — the household / device agent positioning and the ownership table, dated.
- `docs/STATUS.md` — a pointer; no verification claim changed.
- `docs/internal/HANDOFF.md` — "Where the work is" points at the sprints.
- `README.md` — a link under Documentation.
- `CHANGELOG.md` — one `[Unreleased]` entry saying what this pass learned.

## 10. Deferred research items

Carried from section 4 so they are not lost: full-duplex and barge-in;
Pipecat-style orchestration; camera-based state recognition; a phone as a
vision node; world-model-inspired simulation; Matter and Home Assistant
providers; privacy-preserving trajectory datasets. Also deferred, from earlier
documents and still true: a persistent audio player, echo cancellation, a
custom keyword model, a LAN whisper server (superseded by ModelPilot speech),
Blits as the default renderer, and the on-device model benchmark on MTK / NVT
boards.
