# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **A skill's sentence is the skill's before the set's applications are asked, and "open the TV" is the
  television (2026-12-02).** The order was: look the name up among the set's applications, then see whether a
  skill takes the sentence. It held only because the set's names happened not to collide. Checking a module's table
  offline, one that matched parts of names answered "tv" with an application called "… TV" — so "open tv" would
  have opened it. Two changes, both in the CLI: a sentence a plannable skill takes never reaches the application
  lookup; and "open tv", "open the TV", 「打開 TV」, "launch the television" name the television itself, which the
  power skill's own patterns do not take, so they are pursued as `tv_power_on` — the same answer as "turn on the
  tv". "Open Rakuten TV" is still an application. What a module calls a match is the module's business and is not
  trusted for this. Tried against the simulated set and stand-ins only; nothing was sent to a real set for it. A
  box with no set's applications is unchanged, "open the tv" included. 1594 tests.

- **A name the set does not have is answered by the box, not handed to a model (2026-12-02).** "Open <name>" with
  no such application used to go on to conversation, "where a model can ask which". On the real set the model did
  not ask: given `open netflix-not-here` it searched for the nearest name and called `launch_app` on Netflix — an
  application nobody asked for, launched under `--yes`, with no outcome word. That was a test sentence of ours and
  it launched something on the owner's television. What the set has is something the box learns by asking the set,
  so it now answers from that: "I couldn't find an app called "disney" on the television." / 「電視上找不到叫
  「disney」的應用程式。」; when several match and none exactly, it lists them and asks for the full name; when the
  set cannot be asked, it says that and not "not found". Nothing is sent in any of the three. A sentence a skill
  takes is untouched — 「打開電視」 is still the power skill's — and without a set's applications nothing here
  applies. The cost, known: "open" and "start" are ordinary words, and a sentence like "start a timer" on a box
  that has a set's applications is now told there is no such app instead of reaching a model. The simulator's
  pinned limits are down to two (waking the set, a port with no signal). 1592 tests.

- **A launch waits for the application to arrive before it is read back (2026-12-01).** The first time "open
  YouTube" ran against a real television, the set took the launch at once and the application was on the screen —
  seen by the owner — and the record said `unverified`: the read-back was made straight away and the set did not
  yet name the application as in front. Measured on that set, the launch was accepted in 19 ms and the foreground
  read turned 450 ms later. It is the same lesson as CEC standby the same day: a command that is accepted is not a
  state that has been reached, and a read made too early reports the past. `patientLaunches` (`app-launch.ts`)
  polls the set's foreground after a launch until it names that application or four seconds have passed, then
  returns either way; it decides nothing, the read-back still does. From the HDMI input, typed on the Pi, in
  English and Chinese: `tv.app.launch(appId=YouTube) — verified · wanted tv.foregroundApp = YouTube · read YouTube`,
  "Opened YouTube." / 「已打開 YouTube。」. One application on one set, with the application already warm; a cold
  start may take longer than the wait, and would then be `unverified`, not wrong. A set that can never say which
  application is in front now costs four seconds per launch. How the set is asked is in its private module and
  not here. Seen and not fixed: a name the set does not have still goes to the model, which searched for the
  nearest name and launched that through `launch_app` with no outcome word. 1591 tests.

- **The keyword spotter is the default wherever it can start (2026-11-30).** It had been the Pi's setting since
  2026-11-10 and the code's default had stayed `transcript`, which on a box with a hosted recogniser means every
  sound the voice detector keeps — the television, the next room — is uploaded to be searched for one word. Now,
  when nobody has chosen: with a wake word, a model on the box and something to recognise what follows, the
  spotter runs; otherwise the transcript is searched as before, and a box with a hosted recogniser says so in one
  line with the reason the spotter is not running. `hearth setup` does the same quietly — it switches the spotter
  on when it finds the model and tells a box without one nothing new. The two ways of not getting it stay apart:
  `--wake-detector kws` that cannot start is still an error, never a fall back, and `--wake-detector transcript`
  is still respected (`chooseWakeDetector`, kws-config.ts). Backlog HEA-P0-01. 1458 tests.

- **When the work is done, Hearth says it is done (2026-11-13).** Until now the box read its record aloud:
  `Done: tv.audio.set_volume(level=45).` The owner, after the first session in which things worked: when the work
  has been carried out the agent should say so, not answer with a function call. The reply and the record now
  part ways (`apps/cli/src/say-outcome.ts`). The reply is a sentence in the language the person spoke — "The
  volume is now 45." / 「音量已調到 45。」, "Switched to HDMI 3." / 「已切換到 HDMI 3。」, "Muted.", "The TV is off."
  — and the record, one exact line per step with its outcome and what was read back, goes to the terminal
  (`  = tv.audio.set_volume(level=45) — verified · wanted tv.volume = 45 ±8 · read 45`). What a sentence may claim
  did not change: only a `verified` step is said as done, and a volume is said from the number the set read back,
  not the one asked for; `satisfied` is "already"; `unverified` is "I sent the command to …, but nothing here can
  confirm it"; a failure names what was tried, gives the reason and still ends "Shall I try again?" /
  「要再試一次嗎？」. A capability with no sentence of its own keeps the record's wording rather than a vaguer
  one. The television shells still use core's `summarizeOutcome`; this is the Pi's voice. Reasons that come from
  below — a tool's error, a policy's refusal — are still in English inside a Chinese sentence. 1409 tests.

- **Hearth talks to ModelPilot and to nothing else.** The owner's decision of 2026-11-10: no other model provider
  anywhere in the repository. Gone are `--llm` / `--model` / `TV_AGENT_LLM` / `TV_AGENT_MODEL` / `TV_AGENT_API_KEY` and
  `--key` in the CLI (each now an error or a warning that says where ModelPilot's keys live), `--asr openai` and
  `--asr <url>` (only `modelpilot` and `local` remain), `--tts <url>` (only `modelpilot`), `llmBaseUrl` / `llmModel`
  in `config.json`, `?llm=` / `?model=` / `?key=` and the `__AGENT_LLM_*` globals on every television host and in the dev
  harness (`resolveLlmEndpoint` deleted from `llm-connectors`), the Android host's reading of a provider key from the
  keystore, and `tools/mock-llm-server.mjs` — the emulator acceptance scripts run the offline brain that is already in
  the bring-up bundle and need no server. The OpenAI-schema wire client stays because it is ModelPilot's protocol,
  and is built only from a ModelPilot configuration; the offline scripted brain stays as a test fixture (`?demo`, CI,
  acceptance) and the CLI no longer falls back to it: a Pi with no key still acts on the local skills and answers a
  question with the fact that nothing is configured to answer it (`apps/cli/src/no-modelpilot.ts`). `hearth setup`
  now insists on the ModelPilot key for `--asr modelpilot`, writes an env template that names only `MODELPILOT_*`
  keys, and reports a leftover `TV_AGENT_API_KEY` as a key to delete and revoke. Not touched, and named so nobody
  assumes: the Kotlin side of the Android host still has `getLlmApiKey` and the `-e key` intent extra, unused by
  the bundle, to be removed the next time the APK is built. 1320 tests (eight endpoint-resolver tests gone, two
  CLI tests added).

### Added

- **A microphone that comes up as noise is opened again, and the box says so (2026-12-02) — a stopgap.** Forty
  minutes of listening on the Pi and nothing spoken woke it. The keyword spotter was not the reason: fed a
  synthesized wake word directly it fires. The ReSpeaker HAT's capture was: at one setting, in a silent room, 32
  opens in a row read a floor anywhere from rms 0.004 to 0.56, and five of them were quiet. The rest were white
  noise or a steady rumble on all four channels, held for as long as the capture was, with a kernel trace in the
  voice-card driver at every start. A voice at a metre is 0.02–0.04 at that gain. So a box that drew a bad open
  heard nobody for its whole run and looked like a quiet room — and `hat-check` passed, because it asks that no
  channel be flat and noise is not flat. `createArecordInput` now takes `settle`: the quietest 100 ms of a
  capture's first moments must be under 0.04 or the capture is closed and opened again. The quietest, not the
  average — a room with a television on has gaps and a capture that came up as noise has none. Audio is passed on
  while it is watched, so a good open costs nothing. The listener gives it 24 opens of 0.8 s and says what
  happened: opened quiet, settled on open N, or still noise and listening anyway. On the Pi, six starts in a row
  settled on open 3 to 7, four to nine seconds after "listening"; before the tries were raised from 5, two starts
  of four gave up. Not shown: that a person's wake word is now heard — nobody has spoken to it since. And not
  solved: why the board does this (driver on kernel 6.18, the HAT, or a supply that has read under-voltage all
  day); a room loud without a pause is taken for noise and costs the tries; `hat-check` still passes a noisy
  board. 1669 tests.

- **A pairing number is a thing somebody copies by hand, and the first person to try could not (2026-12-02).**
  The owner paired a real phone with the family page the afternoon it was built, and the step that lets a phone in
  did not work for a person. The number was shown on the set as a reply — a strip that is there for some seconds —
  and was gone before it could be typed. It was spoken once, inside a sentence that also read out the address: 26
  seconds of speech with six digits somewhere in the middle. The pairing only happened because the number could be
  read out of a log, which no household has. Three changes, each from that:
  the number stays on the picture until it is used or void (`TvModule.onNotice`, a line a module holds up until it
  is taken down; reply strips coming and going must not remove it); aloud it is the six digits with a pause between
  each, twice, and the address is spoken only when there is no screen to hold it (a turn's answer can now carry a
  `spoken` sentence that is not the one that is read); and "say it again" / 「再說一次」 / 「太快了」 gives the same
  number with the minutes it has left — a new number each time would void the one being typed. Those bare words
  mean the number only while one is waiting. The room is also told when a phone is let in (「小明的手機配對好了。」):
  who may look at this television does not change in silence either.
  Also seen in that session and not solved here: nothing spoken woke the box at all — no line was heard from start
  to finish, so "pair a phone" was typed in; and the speech service refused the Chinese sentence (422, no speech
  target for this language and speed), so the number was read by espeak-ng, which is hard to follow in Chinese.
  On the Pi with the real set after the change: the turn reported the number as held on the screen and the spoken
  sentence took 19 s instead of 26; whether the line is on the picture is the owner's to say, the box cannot read
  its own overlay back. 1663 tests.

- **The family page: a phone on the home network sees how the television is and can put it back (2026-12-02).**
  The person who buys this box for a parent is not in the parent's living room, and when the call comes they have
  been guessing at keys down a telephone. `--family-page` (kept by `hearth setup`; off unless asked) serves one page
  from the box: a sentence about the set, one button, and what happened lately. The button does what 「電視不能看了」
  does and nothing else — there is no route by which a paired phone sends a sentence, an input or a volume, and a
  test asks for each. A phone is let in from the room: "pair a phone" / 「配對手機」 makes the box say a six-digit
  number (shown on the set with the address), good once, for ten minutes, void after five wrong tries; the box
  keeps a hash of the phone's token in `family.json` (0600) beside the config and never the token. "Forget all
  phones" lets everyone go, and a phone can unpair itself. When the button is pressed the box says so aloud, with
  the name the phone gave — nobody's television is moved in silence — and the name is cut down to letters and
  digits first, because it is spoken in someone's living room. The page says "an app" and never which; the state
  it is sent has no field a name could go in. A set that did not answer is not described from memory, and "looks
  right" is said only when input, mute and volume were all read this time.
  What trying it taught: a box not started with `--yes` declined every press — the switch asked for consent and
  there was nobody at the terminal to ask. The press is now its own consent, for the one plan it starts and only
  while that plan runs. And a turn in the room and a press on a phone are now taken one at a time; before this a
  typed line could already start while a spoken turn was in flight, each reading the other's half-made state.
  On the Pi against the real set, with the set already on its television input and the Pi's speaker muted: paired
  with the number, state read (power over CEC, HDMI 4, not muted, a picture coming in), button pressed → nothing
  sent, the answer listed what was read, the sentence for the room was composed; unpaired → 401.
  What this is not: it does not leave the house. Outside the home network — which is where the person it is for
  usually is — nothing reaches the box, and that needs a relay somebody runs and a credential the box does not
  hold today; both are the owner's to decide. There is no TLS on the home network. Not yet done on the real set:
  a press that had something to put right, a real phone's browser, the number heard rather than read, and the
  sentence actually spoken in the room. 1657 tests.

- **Where television comes from is learned by showing the set, not by naming a port (2026-12-02).** The watch
  feature needed one fact about the household and took it as a flag, which is a thing the person setting up a
  parent's box should never have to find: they know which picture is "television" and may not know it is HDMI 2.
  So they put the set on it and say 「記住這是看電視的地方」 / "remember this is where we watch TV"; the input is
  read from the set, saved to the config, and used from that sentence on. An application is not an input and a
  read that did not answer is not a fact — in both cases nothing is remembered and the reply says what to do
  (what the box believed a moment ago is not used; the read that counts is this one). Asked to watch before anyone
  has said, the box no longer passes the sentence on: it says how to tell it, in one step. `hearth setup` shows a
  Television row either way and still takes `--watch-source hdmi1`; a re-run that does not mention it keeps it.
  On the Pi against the real set, on a copy of the config: asked to watch first → told how; told to remember with
  YouTube in front → refused, with the reason; on HDMI 4 → 「記住了：看電視是 HDMI 4。」; then, in a new process and
  with no flag, 「電視不能看了」 from YouTube put it back.
  One thing the real set showed that is not solved: some seconds after an application is started from an HDMI
  input the set's mute reads true — still true 1.5 s later — and is false again within half a minute with nothing
  sent by us; its volume also moved by one step in the same run. Asked in that window the box unmutes and says it
  was muted, which is what the set said. A "muted" read is now asked twice so that a single wrong read does
  nothing, and "it was muted" is said only when it was read so; the longer case stands, cause unknown. 1624 tests.

- **「電視不能看了」 — the first feature built for the person the product is for (2026-12-02).** The owner decided
  the same day that Hearth is to be something an ordinary household buys, and that the first household is a
  parent's: a box bought by their children (PRODUCT_PLAN, "Revisited 2026-12-02"). What goes wrong in that living
  room is rarely a fault — a wrong key leaves the set on an input with nothing on it, inside an application, muted
  or at volume 0 — and the person in front of it does not say "switch to HDMI 1". They say the television is
  broken. No skill took those words.
  `apps/cli/src/watch-tv.ts`: the household says once where television comes from (`--watch-source hdmi1`,
  `$HEARTH_WATCH_SOURCE`, `watchSource` in the config), and "I want to watch TV" / 「我要看電視」 and "the TV isn't
  working" / 「電視不能看了」 / 「沒有畫面」 / 「電視沒有聲音」 mean one thing: read the set, put it back there awake
  and audible as one planned goal, and say what was wrong from the steps that had to be taken — 「電視剛才在
  HDMI 3，已經切回 HDMI 1。」, 「電視本來是靜音，聲音已經打開。」, 「音量本來只有 0，已經調到 15。」. A step that failed
  is said as a failure in a sentence a person can use (「我想把電視切回 HDMI 1，可是沒有成功。要再試一次嗎？」) with
  the exact record left to the terminal. Where the set can say, a right input with nothing coming in is said to be
  that, with the one thing a person can do: 「可能是機上盒沒有開。請看看機上盒的燈有沒有亮。」 When nothing was wrong
  as far as the box can read, it says exactly what it read, sends nothing, and points at the box it cannot see.
  A household that has not said where television comes from is left as it was.
  On the Pi against the real set, typed, with the Pi's own port standing in for a set-top box: from YouTube, from a
  dead HDMI 1, and muted, each was put back and read back `verified` and the sentence named what had been wrong;
  with a dead port as the source it said the box may be off. Not done: a real set-top box, a spoken sentence, a
  person who did not write it. Seen and not explained: with YouTube in front the set read as muted and was
  unmuted. What it cannot see it does not claim — a set-top box that is on and showing its own error page has a
  signal. 1615 tests.

- **The signal read met a real set, and was wrong twice before it was right (2026-12-02).** The entry below this
  one shipped a guess — a source is slow to lock, so wait on "no signal" and believe "signal" at once — and a
  simulator that agreed with it. On the real television three dead ports each answered "signal present" for the
  first 250–500 ms after the switch and "no signal" from then on; the live port answered "present" throughout.
  The guess had the direction backwards, and would never have said anything. `pictureArrived` now believes neither
  answer before 1.5 s (`SIGNAL_SETTLE_MS`; the set was stable by 0.8 s), then a signal at once, and "no signal"
  only if it is still the answer at 4 s — which keeps room for a source that really is slow. Every verified input
  switch on a set that can say now costs 1.5 s before the reply, and a dead port 4 s.
  The second miss was ours and the simulator hid it: `withTv` copies a module's system calls from a fixed list,
  the new read was not on it, and the scenarios asked the module directly where the CLI asks the platform — so 47
  scenarios passed and the real set's dead port went unmentioned. The read is on the list, a test pins that it is
  carried and bounded, and the scenarios now ask the platform.
  Then, typed on the Pi: "switch to HDMI 1" → `verified`, "Switched to HDMI 1. Nothing is sending a picture there,
  though."; 「切換到 HDMI 2」 → 「已切換到 HDMI 2。不過那個輸入現在沒有畫面。」; "switch to HDMI 4" (the Pi itself) →
  "Switched to HDMI 4." and nothing more. One set, three dead ports and one live one; a source that is plugged in
  and asleep has not been tried, and is the case the 4 s is for. 1604 tests.

- **A switch to a port with nothing plugged in says so, where the set can tell (2026-12-02).** The simulated
  television had pinned it as a limit: "switch to HDMI 3" was `verified` and the screen was black, because nothing
  in the HAL read whether a port carried a signal. `SystemControl.hasSignal` is now an optional read — `false` for
  a dead port, `undefined` for a set that cannot say — and after a verified input switch the CLI asks it
  (`apps/cli/src/input-signal.ts`). The outcome word does not change: the input did switch and reads so. The reply
  adds the second fact beside the first — "Switched to HDMI 3. Nothing is sending a picture there, though." /
  「…不過那個輸入現在沒有畫面。」 — and the record carries a note that is not a step. A source takes a moment to
  lock, so "no signal" is believed only when it is still the answer three seconds on; a signal, or a set that
  cannot say, ends the wait at once. A switch that failed is not also described as a dead port.
  **Simulator only.** No real set implements the read: on the Pi nothing changes until the set's module does, and
  whether three seconds is right for a real source is not known. The library is 47 scenarios with one limit left —
  nothing wakes the set in a room whose only way to it is a module — which is a fact about that room, not a gap
  in the software. 1601 tests.

- **"Open Netflix" is a plan with a read-back, not a favour asked of a model (2026-12-01).** It was the one
  everyday command the box could not close by itself: with no ModelPilot it said nothing was configured, and with
  it the model called `launch_app` in conversation — no plan, no outcome word, and a launch the set accepted and
  never showed was reported as done. `apps/cli/src/app-launch.ts`: a whole utterance that is "open <name>" (English
  or Chinese, with or without what is left of the wake word) is looked up among the set's applications, and when
  the name means exactly one of them the agent pursues the goal "that application is in front". The launch is read
  back through a new reader, `tv.app.get_foreground`: `verified` when the set says it is in front, `failed` with
  the one that is in front instead, `unverified` when the set shows nothing or cannot say. The reply uses the
  application's name, not its id — "Opened Netflix." / 「已打開 YouTube。」. A name the set does not have, or one
  that could be two applications, sends nothing and goes on to conversation, where a model can ask which; and
  「打開電視」 names no application, so it is still the power skill's. It stays a medium-risk step and is asked
  first.
  A television module can now supply the applications (`TvModule.apps`, bounded like every other call into a
  module) — a box beside a television has none of its own. That is the abstract half only: **on the Pi nothing
  changes until the set's own module implements it**, and a module that cannot tell which application is in front
  will get `unverified`, which is the truth. Kept out of core on purpose: the television bundles are at 99 % of
  their size budget, and core cannot assume a foreground read on every target.
  The simulator's library is 46 scenarios with three limits left (waking the set, a port with no signal, an
  application that is not installed). Not tried on a real set. 1588 tests.

- **Told to stop, the box stops talking — and stops (2026-12-01).** A stop that arrived while the reply was being
  spoken used to wait for the sentence: 5.6 s on the Pi between the signal and the exit. The owner: make it be
  quiet at once. `VoicePipeline` gains an optional `stopSpeaking()`; the Linux voice keeps a handle on the sentence
  in the speaker and kills the player where it is, does not wait for a voice the service is still making, and does
  not let espeak-ng take over a sentence nobody wants — being told to be quiet is not a failure to speak. The CLI's
  stop calls it and drops the sentences still queued from a streamed reply.
  Measured on the Pi, which is how the second half was found: with the speech cut the turn ended 14 ms after the
  signal and the process still took 5.3 s to exit. It was waiting for ModelPilot's *shadow* plan — a comparison
  made behind the answer, which a one-shot command waits for so it can be logged. After a stop it is no longer
  waited for; that log line is what is given up. Signal to exit on the same clip: **264 ms**, the step verified
  and read back first as before. The sink was muted for these runs, so the cut was seen in the timings and not
  heard by anyone. 1570 tests.

- **The Pi and the real set, the same afternoon: three things the simulator could not have found (2026-12-01).**
  The day's work was run on the Pi against the television; the note at the end of
  `docs/platform/reports/pi3b-titanos-mt9620.md` has the readings. Three of them changed code.
  - **A television that went to standby was reported as failed.** "Turn off the tv" over CEC: the set was in
    standby six seconds later, and the read-back had arrived while the panel was still on — `failed (read back
    devices.tv.power = on)`. The CEC power commands can now wait for the device to say it has got there
    (`settleMs` in `packages/adapter-cec`, asked once a second, eight seconds on a Pi), ending early when it does
    and at once when it does not answer at all. Run again on the set: `tv.power.off — verified · read standby`,
    then `tv.power.on — verified · read on`.
  - **The spoken question did not match the typed one.** 「小爐小爐，現在音量多少」 is recognised as
    「小爐現在音量多少?」 — the detector's pre-roll replays the end of the wake word — which is not the whole
    question, so it went to the model and took eleven seconds. What is left of the built-in wake words is now taken
    off before the question is looked for. Run again: 「現在音量是 27。」, 83 ms from transcript to reply.
  - **No spoken turn had a wake → end-of-speech time.** The interval subtracted two `at_ms` values that are on
    different clocks: the voice detector is reset when the wake word fires and counts from there. It is timed on
    the wall clock as the events arrive now, and the next spoken turn's record had `listen: 520`.
  Confirmed without a change: `hearth modelpilot check` against the hosted service (10 verified, the streamed-chat
  row unverified, Chinese speech failed with `422 no_allowed_audio_capability` as expected); the keyword spotter
  chosen with no `wakeDetector` in the config; the questions typed, five of five right against the set's own
  readings; a stop signal during a spoken turn — the step was verified, nothing further was sent, exit 0; the
  turn record's room and planner fields.
  Seen and not fixed: a stop that arrives while the reply is being spoken waits for the sentence to finish (5.6 s)
  rather than cutting it; the two English synthetic clips were not caught by the keyword spotter today though the
  Chinese ones were, cause not found; `get_throttled` was `0x0` at boot and `0x50005` under load, so no time taken
  today is a latency to quote. 1566 tests.

- **"What's the volume?" is answered by reading it, and "turn off the tv" reaches the module's standby
  (2026-12-01).** Both were limits the simulated television pinned the same morning.
  - A question about the set — how loud, is it muted, which input, in English or Chinese — was conversation: two
    ModelPilot round-trips for a fact one read away, and no answer at all without ModelPilot from a box that could
    read it. `apps/cli/src/status-question.ts` recognises the question when it is the whole utterance and answers
    from a read made for it: "The volume is 30." / 「現在音量是 30，目前是靜音。」. Nothing is said from memory: if
    the set cannot be read the answer is "I couldn't read the volume from the television just now." The first
    version decided a reading was fresh by its timestamp and a test caught it saying the remembered 20 for a set it
    could not reach — a command and a failed read in the same millisecond look alike by time. Freshness is now
    taken from the read's own result. The simulator benchmark goes from 40 of 50 to 50 of 50
    (`bench/voice/sim-baseline.md`); on the Pi this should take the planner's five seconds off the two question
    commands, which has not been measured.
  - `powerStandby` was in the HAL and nothing offered it, so with a module that could put the set in standby the
    box said it could not — while `hearth report` credited the module with it. `moduleStandby` in `room.ts` now
    offers the module's standby as `tv.power.off`, only where nothing else does: over CEC the set's power can be
    read back, and that route stays first. Through a module nothing reads the set's power, so the outcome is
    `unverified` — "I sent the command to turn off the TV, but nothing here can confirm it." — whether the set went
    to standby or acknowledged and stayed on; the scenario for each pins the same word. It is a medium-risk step
    and is asked first like any standby. Waking the television is still out of reach without CEC.
  Forty-one scenarios now; four of them limits (waking the set, a port with no signal, two for applications).
  Neither change has been tried on the Pi or the real set. 1558 tests.

- **A television that is not there, thirty-seven things it can do to a command, and the benchmark run on every
  change (2026-12-01).** `apps/cli/src/sim-tv.ts` is a deterministic set behind the same `TvModule` contract a real
  one implements, with faults a scenario switches on: an answer that comes late, a write that is acknowledged and
  does nothing, a reading that is wrong once, a set that drops off and returns, a volume that stops at 60 or moves
  in fives, a port with nothing on it, an application that never starts. `sim-scenarios.ts` is the library — each
  scenario a sentence said to the whole stack and the outcome word every step must get — and all of it runs in
  `pnpm test` in about three seconds. `sim-bench.ts` gives the ten commands of `bench/voice/commands.json` to the
  same stack as their words, five times each, judged by the replay tool's own `judge`; the test pins the eight the
  box closes by itself at five of five, each recovered after a turn with the set unreachable, so a change that loses
  one is a red build. `pnpm bench:sim` prints the report and `bench/voice/sim-baseline.md` is the first one;
  `tools/voice-replay.mjs --tv sim` plays recordings against the simulated set (not yet run: it needs recordings).

  What it found on its first day, which is what it is for:
  - **A command that was performed was being reported as failed.** A set that did what it was told and answered
    after the limit — or dropped off between the write and the read — had the write retried and the step called
    `failed`: "I couldn't set the volume to 20" about a volume that was 20. The executor now reads back once after
    a tool that errored, before saying anything: a reading that agrees is `verified` (the record says the answer
    was lost and it was read back afterwards), one that disagrees is `failed` with both values, and a set that
    still cannot be read leaves the failure as it was. `packages/core/src/planner/executor.ts`.
  - **The television's own power is out of reach.** `powerStandby` is in the HAL and no capability offers it, so
    "turn off the tv" is answered "I can't do that on this TV" in a room where the module could do it. Pinned as a
    limit, not fixed here.
  - **A question about the set needs a model.** "What's the volume?" is conversation; with no ModelPilot the box
    does not read the number out although it can read it. Two of the ten benchmark commands are this, which is why
    the simulator's rate is 80 % and not 100 %. Opening an application is the same.
  - **A port with no signal is invisible.** The switch is `verified` and the screen is black; nothing in the HAL
    reads a signal.
  - A set that moves in steps answers "The volume is now 45. It still isn't quite where you asked." to a request
    for 43 — verified within tolerance and unmet exactly, both said. Left as it is and noted.

  The simulator measures everything between a correct transcript and a verified reading. It does not measure
  recognition, the room, or a real set's manners; those numbers still come from the Pi. Backlog HEA-P1-01 and the
  simulator half of HEA-P1-04. 1543 tests.

- **A turn's record now holds the room, the planner and the pause (2026-12-01).** The record kept since 2026-11-19
  said what was done and how long it took, but not the state it was done in. Each line now also carries what the
  box believed about the room when the turn began and the facts that were different when it ended
  (`"tv.volume": {"from": 20, "to": 10}`), who planned — this box with no model, ModelPilot, or this box after
  ModelPilot gave nothing usable — with the cost ModelPilot reported for its plans, and the time from the wake word
  (or the window opened after a question) to the end of the person's speech, taken on the audio stream's own clock.
  `hearth turns` adds those to its summary, and `hearth report` on a box that keeps a record gains three `turn log:`
  notes of counts and times — never the words, because a report is pasted into an issue. Learned while testing it:
  a box that has just started believes nothing about the room, so the first record after a start has no `before`
  and its changes have no `from`. That is written down as it is; the record does not query the television to have
  something to say, since six queries a turn would slow the thing being measured. A plan ModelPilot made with no
  cost reported is said as "no cost reported", not as free. Still not kept: token counts (ModelPilot's plan answer
  carries a cost and no usage) and the cost of a conversation turn, which the router does not report to the box.
  Tested on ten commands against the mock living room — ten records, each with goal, steps, outcomes, state and
  planner; not yet written on the Pi. Backlog HEA-P1-03. 1489 tests.

- **Stopping in the middle of a turn is safe (2026-11-30).** A Ctrl-C or a `systemctl stop` used to land wherever
  it landed: between a command and its read-back, or — under `--serve` — it waited out the whole turn, spoken
  reply included. The first SIGINT or SIGTERM now ends the turn in progress on purpose: the step already sent is
  let finish and is read back, because a command cannot be unsent and its outcome is worth knowing; no further
  step is started; nothing is spoken to someone who has just told the box to stop; the microphone is closed and
  the ring put out. The reply says what was done and what was not — "The ps5 is on. Stopped: 1 more step was not
  started." — and never asks whether to try again. A conversation with the model is abandoned, and that is not
  counted as a failed turn. A second signal does not wait. At an empty prompt Ctrl-C ends the session rather than
  waiting for a line. Backlog HEA-P0-05, the safe stop. The turn's half is tested on a two-step plan stopped
  after its first step; the signal handling itself has not been exercised on the Pi. 1472 tests.

- **The speech routes get what the chat route had: one more try, a bound, and three rows in the check
  (2026-11-30).** On 2026-11-13 one request in four to the speech route was `503 audio_providers_unavailable`, and
  each cost a reply in espeak-ng's voice. Recognition and speech are now asked once more when the service could not
  be reached or answered 5xx — never for a 429, which is asking us not to, nor any other 4xx, which is an answer,
  nor a timeout, where a second wait of the same length is no help to someone standing at the box. And the
  recognition request, which had **no bound at all** — a service that took the upload and never answered held the
  turn and the microphone for as long as it liked — gives up after 30 s (three times the slowest measured) and says
  `transcription timed out`. `hearth modelpilot check` asks the two routes directly: an English sentence and a
  Chinese one each have to come back as a WAV, and the English audio, sent back to be recognised, has to come back
  as its own words. A language the service refuses fails its own row with the service's reason; audio heard as
  other words is `unverified`, because the route answered and the recogniser misheard. Nothing is played and no
  microphone is used. Backlog HEA-P0-02. 1467 tests.

- **`hearth report` says who performs each action, or that nothing does (2026-11-19).** A Pi beside a
  television reaches it three ways at once — its own audio stack, HDMI-CEC, a module that talks to the set over
  the network — and which of them answers "set the volume" was only discoverable by reading the code. The
  report's notes now carry it, one line per provider: `performed by the television module (…): read the volume,
  set the volume, …`, `performed by HDMI-CEC: turn on the television, …`, `performed by nothing — <the probe's
  reason>: launch an application`. It is read from the capability graph after the boot probe, so it is what the
  planner will use. One thing it states that the graph does not know: on a Pi with no television module the
  volume it sets is **the box's own audio, not the television's** — the commonest way for a `verified` volume
  change to leave the room exactly as loud as before. Backlog HEA-P0-05, the provider half
  (`apps/cli/src/providers.ts`). 1452 tests.

- **Each turn is written down on the box, with how long each part took (2026-11-19).** The owner's live sessions
  had been read off pasted scrollback, and "7 to 15 seconds a turn, 4 to 6 of it recognition" was arithmetic done
  by eye; a latency cannot be brought down by something that does not keep it. On a real box each turn now appends
  one line to `~/.local/state/hearth/turns.jsonl` (`apps/cli/src/turn-log.ts`): when, which conversation, spoken
  or typed, the session's language, the words acted on, each step with its outcome and what was read back, the
  reply, whether it ended on a question, whether the reply fell to the other voice and why — and five times: the
  length of the recording, end of speech → transcript, transcript → reply, start → first sound, the whole turn.
  `hearth turns` reads it back as counts and a median and p95 per stage; `hearth turns --forget` deletes it;
  `--no-turn-log` keeps none. It is the household's data: it stays on the box, nothing in the repository sends or
  reads it elsewhere, it holds no audio, picture or credential (anything that is not text, a number or a flag is
  dropped on the way in), `--quiet-transcripts` leaves the words out, and it is bounded to two files of a megabyte.
  A record that cannot be written never fails a turn. Backlog HEA-P1-03, the first half: not yet in it are the
  world's state before and after, the wake → end-of-speech interval, planning tokens and ModelPilot's cost
  metadata. Not yet written on the Pi, which was unreachable on the day. 1445 tests.

- **A conversation has a language, and the box is what remembers it (2026-11-13).** The Russian reply was three
  guesses in a row: the recogniser from one clip, the model from one message, the speech route from one reply —
  each from scratch, none told what conversation it was in. Decided with the owner: the box holds a **session**
  and tells ModelPilot on every request; the service keeps no state (`apps/cli/src/session.ts`,
  `docs/modelpilot-session-language.md`). A session starts when the box is addressed, lasts while people keep
  talking, and ends after 60 s of quiet — and then the model's history is cleared, so nothing carries from one
  person's exchange into the next. Its language is chosen inside the household's languages (`--languages zh,en`,
  remembered by `hearth setup`): the wake word is the first evidence, heard before anything is recognised
  (小爐小爐 is Chinese); a whole sentence confirms or changes it; a short answer never does. A spoken transcript
  in a script none of those languages uses is a mishearing — "Sorry, I didn't catch that", in the session's
  language, and it never reaches the model. The model is told the conversation's language with every request and
  told that a message in another is most likely a recognition error; replies to device commands follow the
  session's language rather than the look of one sentence. Recognition and speech requests now carry
  `session_id`, `languages` and (speech always, recognition while a question waits) `language`; both routes were
  measured to accept and ignore them, so they are sent before the service reads them. What is asked of ModelPilot
  is in the new document: choose the language within the list, route speech by the language it is told, drop the
  pace rather than refuse the sentence. Not yet run on the Pi. 1430 tests.

- **A television module that does not answer no longer holds the turn (2026-11-13).** `--tv-module` loads
  somebody else's code talking to a set over a network, and nothing bounded it: a call that never came back kept
  the turn open, and with it the microphone, for as long as it liked. Every call the module supplies — volume,
  mute, input, standby, keys, the picture's layout — now has 6 seconds, and connecting at start has 15. Past the
  bound the call fails with `the television did not answer setVolume within 6000 ms`, the step is `failed` with
  that sentence in the reply, and the box is listening again. The module's own errors and its typed
  `unsupported` pass through untouched. Backlog HEA-P0-05, the timeout. Tested with a module whose calls never
  resolve; not yet seen against a real set that has gone quiet. 1391 tests.

- **The pace, asked again a day later (2026-11-13).** The owner reported the speech route fixed, so the same
  sentence was asked for from the Pi at five paces. No pace or `speed: 1`, English: a 24 kHz WAV (3.0–4.4 s of
  audio, answered in 4.4–9.1 s; one `503 audio_providers_unavailable` in four). `speed` 0.6, 0.8 and 1.25: `403
  audio_provider_not_allowed — This Agent Key does not allow that speech provider`, every time. And two Chinese
  sentences got that same 403 at **every** pace, including none — so a pace, and Chinese, now route to a provider
  the Pi's key is not allowed to use. That is the service's to change, not the box's. What the box can do it now
  does: the retry without a pace no longer looks for the word "speed" in a 400 — the refusal changed its wording
  in a day — but asks again on any 4xx and lets the answer decide: answered without a pace, the pace was the
  reason and is dropped for the run; refused both ways, the first refusal stands, espeak-ng says the sentence, and
  the pace is kept for the next one. So English replies are in the service's voice at its own speed, and Chinese
  replies are espeak-ng until the key is allowed. 1382 tests.

- **The yes and the no, on the Pi against the set (2026-11-12).** A recording of "hearth, switch to HDMI 3", then
  a synthetic "yes" two seconds later, played in as the microphone: the box asked "Switch to HDMI 3? Say yes or
  no.", re-opened the recogniser, heard `Yes`, and answered `Done: tv.input.switch(source=hdmi3)` from the set's
  read-back. The Chinese clip (heard as `小爐切刀 HDMI 3`, which the `hdmi` trigger still vouches for) was asked
  「要切換到 HDMI 3 嗎？」, answered `不要`, and nothing was changed. Three things the runs found that were not
  about confirmation:
  - **ModelPilot's speech route now refuses a pace** (`400 Only speed=1 is supported`). It took one on 2026-11-10,
    the Pi was configured for 140 wpm that afternoon, and since the change every reply had fallen back to espeak-ng
    — the owner heard a robot and asked why. The synthesiser now asks again without a pace when the pace is what
    was refused, says so once, and stops asking for the rest of the run: a natural voice at its own speed is nearer
    to what was asked for than a slow robot. The pace still applies to espeak-ng. A 400 about anything else is
    still a failure.
  - **An answer that is not one drops the question.** The first Chinese run's "不要" was synthesised with an
    English voice and recognised as `Chinese letter`; the question lapsed, the sentence went to conversation, and
    the input did not move. The test's mistake, and the behaviour the design asks for.
  - **Open, not understood:** with five seconds of digital silence in front of the same English clip, the
    utterance after the wake word was cut at 800 ms twice (`hearth sweet heart`, `Barth Swing`) and the command was
    lost; with the clip at the start of the file it was heard whole three times. And a one-shot typed command on a
    box whose config has the voice on does not exit after its answer — it was killed by hand after six minutes.
  The `armed` event is a sentence in the terminal now, like the others. 1380 tests.

- **A question can be answered by voice (2026-11-12).** Until now nothing could say yes at the microphone: an input
  switch asked for by voice reached the policy's `ask`, the only thing able to answer was a `[y/N]` prompt on a
  keyboard nobody was at, and the step was declined every time — and "Shall I try again?" was spoken to a room whose
  answer went to the model as a new sentence. Now a spoken turn that needs consent declines the step, ends on the
  question ("Switch to HDMI 3? Say yes or no." / 「要切換到 HDMI 3 嗎？請說「好」或「不要」。」, in the language of
  the sentence), and the next utterance within 30 s of the question being heard is read as the answer
  (`apps/cli/src/spoken-confirm.ts`). The answer is taken in a second turn, not inside the first, so the microphone
  stays closed while the box is speaking and a question nobody answers lapses with nothing changed. What keeps a
  "yes" from being more than it is: it approves **one request** — that tool with those arguments — on a re-run of
  the sentence that asked, and anything else the re-run wants is asked about in turn; only a whole utterance that
  is an answer counts ("Yes, and turn it up" is a new sentence and drops the question); and the original words
  still have to pass the spoken-text gate, because a yes consents to an action and does not vouch for a mishearing.
  With a wake-word detector the recogniser is re-opened for the answer the way it is after "Yes?"; without one, a
  bare yes or no is taken without the wake word while a question waits, and nothing else is. A typed turn is asked
  at the terminal as before, and `--yes` still answers everything. Proved on the in-memory television (asks, input
  unchanged, yes, switched and read back); 1378 tests.

- **A matched pattern, not a confidence, is what lets a spoken sentence act (2026-11-12).** The ten synthetic clips
  were replayed on the Pi with ModelPilot as the recogniser for the first time. Chinese went from nothing recognised
  to nearly every sentence heard — and 4 of 10 passed, because six were heard and then refused or declined. What the
  run and a second pass over the same clips showed: the service's confidence sat between 0.59 and 0.85 for right and
  wrong transcripts alike (`小爐小爐靜音` 0.81, `笑卢笑卢,笑声一点` 0.77, a correct `Hearth, turn it down.` 0.79), and it
  moved by 0.1 with the prompt alone; the same audio came back in Simplified or Traditional characters; `小聲一點`
  was written `笑聲一點` and `調到` as `掉到` on both days; and once, on a short clip, the transcript was the prompt's own
  vocabulary (`小爐 音量 靜音 Netflix`). So the 0.8 bar stays where it is and the matcher learned the sentences instead:
  five skills (`mute`, `unmute`, `set_volume` with a number in digits or as said — `二十`, `三十五`, `一百` —
  `picture_panel`, `picture_fullscreen`), a fold from the Simplified characters the triggers use to the Traditional
  they are written in, and the two measured misspellings as triggers. `docs/intent-contract.md` lists them and its
  test still pins every trigger. The two web bundles grew past their budget by 1.2 KB; the budget was raised by 3 KB
  with the argument written beside the number, because on any target with a microphone these are not optional.
- **A read-back that disagreed is not sent again; the person is asked.** The executor's one retry is now for a tool
  that could not be reached. When the device answered and the answer was not what was asked for, the step is `failed`
  after one attempt, with both values, and the summary ends "Shall I try again?" — never a second change, made
  silently, to a television someone is watching. Backlog HEA-P0-06, the ask-back. `tools/voice-replay.mjs --yes`
  answers a gated step for the bench, which is how it also became plain that **nothing can say yes by voice**: an
  input switch asked for at the microphone is declined every time, because the confirmation has no spoken path.
  That is the next thing to build. 1360 tests.
- **A recogniser reciting its prompt is nothing heard.** The same day's second replay — 7 of 10 not failed, 6 read
  back `verified`, up from 4 — found the cost of the new `mute` skill within the hour: for the short clip
  "小爐小爐，音量調到二十" the service returned the prompt's own vocabulary, `小爐 音量 靜音 Netflix`, and the recital now
  matched a skill and muted the television. Two changes, either of which would have stopped it: a transcript whose
  every word comes from the prompt (two words or more) is returned as empty and reported to nobody (`isPromptEcho`),
  and the prompt carries names only — the wake words, HDMI, Netflix, YouTube — never a word that is itself a command.
  `笑聲疑點` joins `笑聲一點` as a measured spelling of `小聲一點`. Open from that run: "切到 HDMI 3" answered `Done` and
  the replay read HDMI 4 a moment later, where the English sentence verified. 1362 tests.

- **The afternoon in the room, 2026-11-10: the first sentence from a person.** With the owner at the Pi and the
  television's sound on headphones, the chain ran end to end on the owner's own voice for the first time — keyword
  spotter → ModelPilot recognition → agent → the set's volume 13 → 3, read back `verified` → ModelPilot speech — and
  everything it took to get there is now in the code rather than in a shell history:
  - **ModelPilot's speech endpoints are live** (`/v1/audio/speech` answers 16-bit mono 24 kHz WAV;
    `/v1/audio/transcriptions` answers `verbose_json` with a confidence, `cf-whisper-large-v3-turbo`), so the Pi is
    configured `--asr modelpilot --tts modelpilot`. The on-box recogniser remains the no-network fallback.
  - **"hearth" is heard as "heart".** The keyword model's lexicon has `HEARTH` as `HH AA1 R TH` and the owner says
    `HH AA1 R T`; the recogniser hears "Heart" too. The spotter never fired on the owner's recording at any threshold
    until `heart` was added as a keyword, and then it fired at 3.3 s. The Pi's wake word is `hearth,heart,小爐小爐`.
    V4, filled in.
  - **The microphone's analogue gain** decides whether the spotter can hear at all: the owner's voice at one metre
    through the ReSpeaker at its boot-time 0 dB was rms 0.005–0.010, and the spotter needed eight times that. The gain
    is forgotten at every boot, so `--mic-gain <dB>` / `micGain` sets it at start through `amixer` and reports the
    read-back (`applyCaptureGain`; `unsupported` on any other HAT, `failed` on a channel that reads back differently).
    Measured floors in the office: 0.004 at 0 dB, 0.018 at 6, 0.041 at 12, 0.113 at 20. V1, filled in.
  - **The voice detector's bar follows the gain.** At 20 dB the quiet floor sat on the energy VAD's fixed 0.01, the
    utterance after the wake word never ended, and the ring breathed blue for good with nothing recognised — the second
    live run. `HEARTH_VAD_THRESHOLD` / `--vad-threshold` / `vadThreshold` makes the bar a measured number per box; the
    Pi runs 12 dB and 0.06.
  - **The terminal says what happened in words.** `wake word at 89.0 s — now listening for the command`, and after it
    either the transcript or `after the wake word: N s of audio, nothing recognised` — the `stt_empty` event used to be
    silent, which is why the second run looked like a hang. `pipeline_started` is a sentence too, not JSON.
  - **A typed turn hands the ring back to listening.** After a keyboard command the ring stayed on the turn's last
    colour and the box looked deaf; now it returns to blue once an outcome's hold is over.
  - **The ring's default brightness is 20 %** (was 5, chosen in an evening; by day it read as off).
  - **`--tts-speed <wpm>`** slows the reply for a listener in a second language: espeak-ng's words per minute, and
    ModelPilot's voice is asked for the same pace as a multiple of its normal rate (140 wpm → 0.8). One setting, both
    engines; `hearth setup` remembers it.
  - Two helper scripts live on the Pi, outside the repository: `hearth-live [seconds]` starts the loop by hand with
    everything set, `hat-check` asks the ReSpeaker four questions (codec on I2C, register failures since boot, four
    channels capturing, the ring's SPI) when the HAT seems loose. The second found that this driver prints
    `no PCM clock` and `scheduling while atomic` at every capture start and stop even when audio comes back, so those
    are noted, not failed.
  What is still open from the session: the spoken-text bar (0.8) against real confidences (0.50–0.68 on the owner's
  clips — the gate refused "hearth it turn off" correctly, and would also refuse a correct sentence at 0.6), the
  11–14 s from speech to reply on an under-voltage Pi 3B, and the Chinese sentence, which the owner's recording did
  not contain. 1353 tests.

- **The microphone has to record a frame before it counts.** `detectVoice` takes a `probeDevice` and captures one
  second from it (`arecord -D default -f S16_LE -r 16000 -c 1 -d 1`); a card that is listed and returns no audio is
  reported with the kernel's words — `a card is listed, but a 1 s capture from "default" failed: arecord: pcm_read:2221:
  read error: Input/output error` — in `hearth report`'s `voice.engines` row, in `hearth setup`'s Voice finding
  (`✗`, with "reseat the HAT" as the fix), and in the Linux platform's own capability probe. What was learned: on
  2026-11-10 the ReSpeaker's codec died at boot, `arecord -l` still listed it, and every probe in the repository said
  the box could hear. A listing is a claim; a frame is evidence. The runner now also says when it killed a command at
  its bound (`timed out after 5000 ms and was killed`), which is how the hung capture from `default` becomes a
  reason rather than `exit 127`. Backlog HEA-P0-01, the probe half.
- **Every read-back carries what it wanted and what it read.** A step outcome now has `expected` (`tv.volume = 13 ±8`)
  and `actual` (`13`, or `unknown`), the step line prints them (`… — verified · wanted tv.volume = 13 ±8 · read 13`),
  and a failed read-back says `read back tv.volume = 40, wanted tv.volume = 13 ±8` in the spoken summary. A read that
  does not come back within `verifyTimeoutMs` (default 8 s, `AgentOptions.verifyTimeoutMs`) ends the step
  `unverified: the read-back timed out`, never `failed` — nothing was read to disagree with — and a device that cannot
  be read at all is `unverified` with `actual: unknown` and the reason, which is a different fact from "read, and it
  did not match": one sends someone to the cable, the other to the command. Backlog HEA-P0-06, the first half; the
  ask-back on a `failed` state change is still open.
- **`docs/intent-contract.md`** — the one page listing every device action a sentence may cause, with its tool, its
  arguments and allowlist, its risk level and the read that verifies it, plus the local skills and their triggers and
  what is out of scope on purpose. `packages/core/src/capabilities/intent-contract.test.ts` pins the page to the
  catalogue (ids, tools, every enumerated value, risk levels, every skill trigger), and
  `apps/cli/src/voice-reach.test.ts` pins that only `room.ts` and `ring-brightness.ts` define tools, that neither
  spawns a process, that the shell verbs (`hearth lab`, `hearth cec`) define none, and that a room with a CEC bus
  offers nothing the page does not list — which is how the page learned about `cec_power_status_<device>`, a read the
  CEC transport adds that core does not know. Backlog HEA-P0-04, done; `policy-and-safety.md` links it.
- **`hearth setup` refuses an env file other users can read.** `~/.config/hearth/env` at anything but owner-only
  (`0600`) is a `✗ Keys` finding and setup writes nothing — no config, no unit — until it is `chmod 600`. Setup is the
  step that tells the service to read that file, so writing a unit against a readable key would be setup doing the
  leaking. `--quiet-transcripts` keeps the recognised words out of the terminal and the journal: the trace says that
  something was heard, whether it was for us, and what came of it. `policy-and-safety.md` gains the section that
  states what a sentence can reach and what the box holds, each line naming the test that keeps it true. Backlog
  HEA-P0-07, items 1–3 and 5 tested; the network-down run (V14) is still the room's to do. 1344 tests.

- **A backlog for a verified household and TV device agent, written from what the code and the reports actually
  show (`docs/BACKLOG.md`).** Planning only — nothing was run on the Pi or sent to a television for it. Reading the
  repository against the October–November direction found the shape of the gap: the local half (wake word, VAD, silence
  gate, CEC, the private TV module, read-back verification, the spoken-text gate) is built and mock- or synthetic-voice
  tested, the hosted half (recognition and speech through ModelPilot) is written against a mock the service does not serve
  yet, and **no person has yet been heard** — every voice number is from a file or a robot. Three things the inventory
  named that no earlier document had: the chat fallback lets a model drive tools turn by turn without a plan (HEA-P1-02),
  verification has no timeout and no `unknown` distinct from `unverified` (HEA-P0-06), and the speech path has no retry
  where the chat path has two (HEA-P0-02). P0 is the voice-to-TV pipeline, P1 the simulator, trajectory record and
  benchmarks, P2 research parked until a device-control need shows. Two sprints follow, the first ending when one spoken
  command from a person changes the set and reads back `verified`. `roadmap.md`, `PRODUCT_PLAN.md`, `STATUS.md`, the
  handoff and the README point at it; no verification claim changed. 1325 tests.
- **`--asr modelpilot` and `--tts modelpilot`: recognition and speech through ModelPilot, written against a contract it does not serve
  yet.** The on-box recogniser is a fallback, not a product (see the replay entry below), and a Pi 3B cannot speak with a natural voice
  in time to answer, so both move to the router, which picks the provider as it does for conversation and keeps the providers' keys —
  the box holds a ModelPilot key and nothing else, and never sends the agent's own key there (`apps/cli/src/speech-service.ts`).
  Recognition asks for `verbose_json` and reads a 0..1 `confidence`, which is what lets a spoken sentence change the room (next entry);
  a confidence the service did not give, or one out of range, is never filled in. Speech asks for WAV, checks that a WAV is what came
  back, plays it with `pw-play`, and on any failure says the sentence with espeak-ng instead and prints why. Learned on the Pi: `aplay`
  to ALSA's default device is "No such device" there — the sink is PipeWire's — which the fallback caught the first time it ran. The two
  endpoints are what Hearth asked ModelPilot to build on 2026-11-04; `tools/mock-modelpilot-server.mjs` speaks them and says at the top
  that they are a request, not a description, until ModelPilot ships them and the mock is made to match. `--asr <url>` and a new
  `--tts <url>` still take any OpenAI-schema server. `tts` in `config.json`, `$HEARTH_TTS`. 1325 tests.
- **A spoken sentence nothing vouches for changes nothing.** The replay below caught the model setting the volume to 10 because the
  recogniser heard "小音量". A sentence from the microphone may now change the room only when a local skill matched it — those patterns
  are narrow enough to be evidence — or the recogniser reported a confidence of at least 0.8 (`apps/cli/src/spoken-guess.ts`, a policy
  rule, so it holds for the chat loop and for ModelPilot's plans alike). Otherwise the step is refused with the words that were heard and
  the answer asks for them again. Reading is never refused, and typed commands are not touched. Replayed against the television: the eight
  misheard Chinese and English clips changed nothing (one had muted the set and one had set the volume to 10 before), the two clear
  English ones still worked. `--trust-speech` turns it off. Until a recogniser reports a confidence, a clear sentence no skill knows
  ("音量調到二十") is asked for again too; that is the price, and ModelPilot's recogniser is what lifts it.
- **The television shows where a spoken turn has got to.** The ring on the box has always said heard / working / done, but the person is
  looking at the screen. A `--tv-module` may now take `onVoice` — `awake` when the wake word is heard, `heard` with the words that will be
  acted on (so a mishearing is visible before anything is done), `working`, each step's `outcome`, and `idle` — told in order, one at a
  time, never waited on: a slow screen must not delay the answer. Shaped after how television voice assistants already do it: a strip
  that comes up on the wake word and closes by itself. On one development set the module draws it over the live picture, in full screen and
  beside the picture in panel. The demonstration ran on the set without an error; how it
  looks has not been confirmed by anyone watching yet.
- **The status ring is dimmer by default, and Hearth can be asked to change it.** The ring was reported too bright in a living room. Its levels
  were already low in the APA102's five-bit header (idle is 3 of 31), so a quarter of them rounds towards nothing; the new `level` option of
  `createStatusRing` scales the colours instead, which have 256 steps, and keeps the order between idle, work and an answer. The owner watched the
  ring at 10, 25 and 75 % of the old levels and chose **5 % as the default**. `--led-brightness <percent>`, `$HEARTH_LED_BRIGHTNESS` and
  `ledBrightness` in `config.json` set it; `set_led_brightness` / `get_led_brightness` let the model change it when asked ("make your lights
  brighter"), repaint at once, and write the new value to the config so it outlasts a restart. The tool says `read_back: false` every time: the ring
  is write-only, so the level reported is the one written, never one seen. Its description sends "brighter" about the picture elsewhere. 1301 tests.
- **Spoken commands, recorded once and replayed against the television: `tools/voice-record.mjs`, `tools/voice-synth.py`,
  `tools/voice-replay.mjs`.** `bench/voice/commands.json` lists ten commands with the wake word and what the television should read back after
  each (`volume` up/down/a number, `mute`, `input`, `layout`, words the answer must contain). The replay plays each clip into Hearth as its
  microphone, reads the television through the same `--tv-module` before and after, judges (`apps/cli/src/voice-replay.ts`: `verified` only from a
  reading, never from the answer's own words), and puts the set back. Clips stay on the box — a person's voice — and a synthetic set can be made
  offline with the neural voices sherpa-onnx already runs there. Learned on the first runs, Pi 3B to a development television, synthetic voices:
  the wake word was caught 10 of 10 times and the command after it was not — the on-box recogniser turned "小聲一點" into "小声鼎鼎" and "HDMI 3"
  into "H", 4 of 10 verified. That recogniser is a fallback, not the product: recognition, speech and understanding go through ModelPilot next.
  Worse than a miss, the model **acted on a garbled transcript** ("小音量" → volume 10, answered as if asked); a low-confidence sentence should be
  asked back, not guessed at, and that is the next thing to build. And the television **lowers its own volume, a step at a time, while the box's
  HDMI audio plays for more than about three seconds** — reproduced with espeak-ng alone and nothing of Hearth running — so the replay reads the
  set when the answer is printed, before it is spoken, and every long spoken reply is for now a quiet "turn it down" of its own.

- **`hearth --tv-module <path>`: the Pi drives a television over the network through a module that does not live in this repository.** On a Pi the
  platform adapter describes the Pi — its microphone, its speaker, its own ALSA volume — and the television is somewhere else, reached in a way that
  differs per set and is sometimes not ours to publish. A module (`createTv(env)` or a default export, `apps/cli/src/tv-module.ts`) returns HAL-typed
  `system`, `display` and `navigation` members, and `withTv` lays them over the box's adapter **per method**: whatever the module does not offer stays
  the box's, which for input switching on a Pi is an honest `unsupported`, not an imitation. An `onTurn(input, output)` hook lets a module show the
  exchange on the screen; `init()` failing stops the start, because a television that cannot be reached is not one to pretend to drive.
  `$HEARTH_TV_MODULE` and `tvModule` in `config.json` carry it like every other flag. `private/` is git-ignored for such modules. Learned getting
  here: the architecture is now *always* a Pi beside the television, and the television's own app surface is not where control has to live — on one
  development set it could not reach the platform at all from an app page, while the Pi could. Nine tests, including "turn it down" lowering the far
  television's volume and leaving the box's alone; run once from a workstation against a real set (volume read through the module, nothing changed).
  1279 tests.
- **Experiment 1 on the HKC: a Tizen page signed with an ordinary developer certificate can read and switch the television's input.** The
  `⛔` in the capability matrix and "signing-gated forever" were wrong. A throwaway probe (`tools/experiments/tizen-input-probe/`: build, sign
  with `tizen-dev`, install, launch under the Web Inspector, read the page) called `tizen.tvwindow.setSource` for HDMI 3, HDMI 1 and HDMI 3 again;
  all succeeded (~1.5 s each) and `getSource()` read back 3 → 3, 3 → 1, 1 → 3, with the set restored to where it started. `systeminfo VIDEOSOURCE`
  lists which ports have a signal (`TV 1` connected, `AV 1`/`HDMI 1–3` not — unconfirmed against a plugged-in device). Also learned: `webapis.tvinfo`
  has **no `getCurrentSource`** here, so the call the adapter makes never answered and its constant `"tv"` stood in for it; `webapis.productinfo` is
  `SecurityError` without its own privilege; the probe's first run taught two signatures from the television's own `TypeMismatchError`s
  (`getSource` takes the window type, not callbacks). **Caveat that mattered:** the television's read-back said HDMI 1
  and the owner, looking at the screen, saw only the probe's page — `setSource` changes the video window beneath the app, and nothing shows until
  the television's own viewer (`org.tizen.tv-viewer`) is brought to the front, which is what `free-my-tv` does and the probe at first did not. With
  the viewer, the owner watched the picture go to a no-signal screen on HDMI 3 (and `VIDEOSOURCE` listed HDMI 1 as connected once a device was
  plugged into it). Launching the viewer suspends the page, so an adapter inside the television must verify first and expect to be suspended.
  Still one set, one certificate, and a port *with* a signal not yet watched. The adapter now does this (next entry).
- **The Tizen adapter reads and switches the input for real.** `getInputSource` used to answer `"tv"` to everything and `setInputSource` refused without
  calling anything; both claims had never been tested. Now `getInputSource` is `tizen.tvwindow.getSource('MAIN')` mapped to our ids (an input it has no
  name for is an error that prints what the television said, not a guess), and `setInputSource` checks the port against `systeminfo VIDEOSOURCE` (connected
  *and* disconnected — a port with nothing on it is still a port), calls `setSource`, **reads it back and fails if the television reports anything else**, and
  only then launches `org.tizen.tv-viewer` after a delay (`createTizenAdapter({ input: { showAfterSwitch } })`; `false` to leave the page in front), because
  that launch suspends the page and a `setSource` without it changes nothing anyone can see. `SecurityError`/`NotSupportedError` and a missing
  `tizen.tvwindow` are `unsupported`; anything else is `failed`. `apps/tizen-app/config.xml` declares `tv.window`. Seven tests; the plan-acceptance Tizen mock,
  which has no `tvwindow`, now correctly reports its input as unreadable instead of `tv`. Unobserved: a port with a signal, a Samsung-branded set, the
  `SamsungCerti` profile. 1246 tests.
- **`?diag&writes&input=hdmi1` exercises the input switch on a device, and a first run of the real app through it.** The diagnostics used to skip `setInputSource` as
  "vendor-gated"; with a named target it now switches, reads back, and reports where the set was and where it went (not restored: on Tizen the viewer suspends the page).
  Packaged as the real app (`package-tizen.mjs --with diag --flags diag --flags writes --flags input=hdmi1`) and run on the HKC, the owner saw the report, then HDMI 1,
  and found the way back by picking the app from the television's list — where it has no recognisable icon, so it is found by guessing. A first package without `--with diag`
  ignored the flags and died with "No model endpoint": diag is a build feature, not a launch flag. 1247 tests.
- **The app icon is a flame on a lit tile, not a dim blue television on near-black.** On the HKC's app list the old icon read as no icon at all, and the owner found Hearth by
  guessing. (The name was already `Hearth` in `config.xml`; what showed as "TV AI Agent" is only the package file name.) Still drawn in code, still placeholder artwork. No code path changed; 1247 tests.
  **Then the owner asked for the hearth itself — 圍爐, the family closed round a fire — and it became a flame inside a ring of five arcs** (the gathering, and five people sitting;
  the gaps shrink and it stays a clean ring at 80 px). The flame's belly is a true circle now: the first drawing cut it flat at the bottom. Code-drawn placeholder, to be overwritten by real artwork.
- **Experiment 2: the video window can be placed without suspending the page — but it is drawn above the page, not under it.** After an input switch the only way to
  show the picture we had was the television's viewer, which suspends the agent. `tizen.tvwindow.show(ok, err, [x, y, w, h], 'MAIN')` places the video window in a
  rectangle instead (the signature is the television's own: `getRect` takes callbacks then the window type, and `show` takes callbacks, a string array, then the type).
  On the HKC, the page kept running through the 20 s hold (four checks, all answered) and with a quarter-screen rectangle the owner saw the page's text and HDMI 1 side by side.
  **But at full screen the owner saw only HDMI 1**: the inspector, run against the real app, found the page intact — its backdrop `display:none`, `html`/`body` transparent,
  the report's text at the centre with nothing opaque over it — so the video plane is above the web layer, and a transparent page does not show through. (A first guess that
  removing the page's backdrop would let it show through was wrong, and the host plumbing written for it was removed again.) The adapter's default is therefore `show: "window"`
  (full screen, falling back to the viewer if the television refuses): the agent stays alive and, at full screen, invisible, and the way back is `tvwindow.hide`, which
  the television accepts but nothing yet calls. Choosing between that, a partial rectangle with a Hearth panel beside it, and the old viewer is a product decision
  (STATUS, Remaining 8). The same inspector run read the diagnostics row off the screen: `system.setInputSource ✅ hdmi1 -> hdmi1, read back; not restored` (the set was already on
  HDMI 1). Two apps in this repo have two ids on a television — `0 debug` takes the Tizen id from `vd_applist` (`tvaiagent0.TvAiAgent`), not the package-dir one. Two apps-cli
  timing tests (`local-listener`, `modelpilot-check`, 5 s budgets) timed out in a full run while the PC was loaded and passed alone: flaky under load, not broken. 1249 tests.
- **A `display` slot on the platform: where the picture is — `fullscreen`, `panel`, or `hearth` (no picture).** The product wants all three (a picture alone when someone is watching, a
  picture with Hearth beside it when the agent has something to say, Hearth alone when asked), and on Tizen they are one mechanism: the video window's rectangle, or its removal.
  `PlatformProvider.display?: DisplayControl` (`getLayout`/`setLayout`), `PANEL_PICTURE` (75 % × 70 %, top-left, 16:9 kept) and `pictureRect()` so the app can lay itself out in the margin without knowing
  the resolution. The Tizen adapter fills it only on a build with `tvwindow.show`. Measured on the HKC beforehand: show → full screen → panel → full screen → hide → panel all answered ok, and
  `getRect(ok, err, 'px', 'MAIN')` — the units argument is what the television wanted; `'MAIN'` alone is a `TypeMismatchError`, which is how the earlier probe's `getRect` came back refused — reads the
  rectangle back, so `fullscreen` and `panel` are verified and a rectangle it does not recognise is an error that prints it. **`hearth` is not read back**: after `hide`, `getRect` still answers the rectangle the window last held (measured), so `getLayout` answers `undefined` — cannot tell — rather
  than naming a layout from a stale rectangle or `hearth` from memory, and the planner reads that as `unverified`. The input switch now places the picture through the same path (and falls back to the viewer if the window
  does not read back). The model now has it too: `tv.display.get_layout` / `tv.display.set_layout` (tools `get_screen_layout` / `set_screen_layout`, offered only where the device has a display slot; low risk, because it
  moves the picture and nothing else, and the agent will do it while it talks). A read that answers nothing leaves our optimistic write standing and the planner calls it `unverified` — which is how
  `hearth` ends on Tizen; a rectangle that does not match is `failed`. Not yet: the app laying itself out in the panel's margin, and a policy for who chooses the layout. 1260 tests.
- **Who decides where the picture is: a resting layout the agent only borrows from.** `createLayoutPolicy` (core) keeps one idea: the picture rests on `fullscreen` (someone is watching); when a turn or a plan
  starts it shrinks to the panel so the agent can be seen, and a few seconds after the agent is done (so the reply can be read) it returns. A layout the *person* asks for — the model calling
  `set_screen_layout`, or a planned step for it that ran — becomes the new resting layout and is not undone by the next reply; a refused one is not adopted; resting on `panel` or `hearth` changes nothing
  (Hearth is already visible); two engagements in one tick make one call. Best-effort: a display that refuses is logged, never thrown into the turn. Wired in the host behind `?layout=auto`, **off by
  default**: on Tizen the video window is drawn above the page, so shrinking the picture today would leave the page's avatar half-covered until the app lays itself out in the panel's margin
  (not yet). 9 tests; 1269 tests.
- **The app moves its avatar when the picture moves.** `DisplayControl.onLayoutChange` (Tizen and the in-memory adapter) calls back after a layout the platform *accepted* — a cue to lay out, not a reading — and
  the device shell, on `panel`, moves the avatar's layer into the strip beneath the picture (the bottom 30 %, where nothing covers it) and tells the avatar to `resize()` (its canvas was fixed at mount; it
  now follows its mount). A build with the on-screen keyboard leaves the avatar alone: the keyboard owns that strip. Only the avatar renderer does this; the right-hand margin is unused. Written
  without a way to see it — the UI package has no DOM in CI — so what it looks like on the television is the next thing to check, and the bundles are at 95 % of budget now. 1270 tests.
- **A reading note on `free-my-tv`, and two of our own claims found untested.** [`simbasjungles/free-my-tv`](https://github.com/simbasjungles/free-my-tv)
  (MIT) is a replacement home screen for Google TV, LG and Samsung; it is not a voice agent, but to be a home screen it lists apps, opens
  them and switches and reads inputs on real LG and Samsung sets — which is where our webOS and Tizen adapters are stubs.
  [`docs/platform/free-my-tv-reference.md`](docs/platform/free-my-tv-reference.md) sets its calls beside ours (nothing run, only the README, `web/tv.js` and
  the two manifests read). What it turned up: LG treats an input as an app (`launch com.webos.app.hdmi1`), reads which ports have a device and
  **the name the owner gave it** ("PS5") from `com.webos.service.eim/getAllInputStatus`, and Samsung offers `tizen.tvwindow.setSource` and
  `tizen.systeminfo VIDEOSOURCE` under a `tv.window` privilege our `config.xml` lacks. And the reading exposed that **our Tizen adapter never asks
  the television to switch input** — `setInputSource` is a hard-coded refusal that calls no API, and `getInputSource` returns the constant `"tv"`
  whatever `webapis.tvinfo` answered. So the capability matrix's `⛔` ("the device refuses it") and the earlier "read works, write signing-gated
  forever" were beliefs, not measurements; the cell is now `❔` with a dated correction, the HKC report has a dated note, and `capability-graph.md` no
  longer says it. Also recorded: our webOS permission names differ from the ones a working LG app declares, and our `es2020` bundle target leaves
  out the 2016–2019 sets `free-my-tv` reaches with hand-written ES5. Five experiments are listed, the first on the HKC; none is run.
- **A Chinese wake word, beside the English one: `--wake "hearth,小爐小爐"`.** The keyword model was never English-only — its own
  examples are pinyin — the helper only knew the English lexicon. Chinese characters now go through `pypinyin`, are split into initial
  and toned final exactly as the model's examples are (`文森特卡索` → `w én s ēn t è k ǎ s uǒ`), and every piece is checked against the
  model's token table, so a syllable it lacks is an error that names it and not a keyword that never fires. A wake word is now a list
  (comma, English or Chinese): the spotter takes them all, the loop strips whichever it heard, and a Chinese word is found at the start of
  an utterance with nothing after it to separate it, since Chinese has no spaces — while an English one still needs its breaks, so
  "hearthstone" is not "hearth". **The name is 小爐 (the owner's choice), and what ships is 小爐小爐 — and that is a measurement, not a
  taste.** Against two neural voices and 39 sentences not for it, 小爐 alone woke **1 of 4** (the bare word 0 of 2) and fired for 5 of the 39 —
  "這個小爐子很好用", "小盧明天要來我們家吃飯", "小魯是我的大學同學" — and **no setting fixed it**: thresholds 0.25 down to 0.05 with boosts of 1
  to 3 all woke 1 of 4 while the false wakes rose to 12. Said twice, 小爐小爐 woke 4 of 4 with 0 false; so did 爐火精靈 and 壁爐精靈, and
  赫斯赫斯 (a transliteration) 3 of 4. Two syllables are too little for this model. `--wake "hearth,小爐"` still works in transcript mode
  and is one flag away. These are synthetic voices and a fixed list, which shows the keyword loads and fires and does not rank anything for
  a person; V4c says what to record. End to end on the Pi with both names set, an 18 s recording of three Chinese sentences not for it and
  then a command: the detector fired once, on the Chinese word, and the recogniser ran once — hearing "精灵把音量", which is the small
  on-box model's accuracy and not the wake word's. (Found on the way: a test harness that starts `hearth --voice` with stdin closed ends at
  once without `--serve`; and running Kokoro, Piper and the evaluation on the Pi at the same time rebooted it.)
- **The wake word is heard before anything is recognised: `--wake-detector kws`.** The attention word was a filter on a transcript, so
  every window with sound in it went to the recogniser — hosted and paid, by default — and a television, a conversation in the next
  room and the recogniser's habit of inventing Japanese sign-offs for a quiet room each cost a request. Now a keyword spotter on the
  box (sherpa-onnx's, ~5 MB, as a Python helper process speaking JSON lines) listens all the time, the recogniser stays idle until it
  fires, and a hosted recogniser is only sent what was said *after* the wake word — and not even that if the recording is shorter
  than 400 ms or never rose above the room. A box that cannot start the detector says why and does not listen; it does not fall
  back to sending everything. New pieces: `WakeWordDetector` gains `load`, `close` and `preRollMs` (the detector answers late, so the
  pipeline replays the last 800 ms into the voice detector, or "hearth, turn it down" arrives as "it down"); `Pipeline.arm()` (after a
  bare "hearth" → "Yes?", the next utterance needs no second wake word); a transcriber engine, so a hosted endpoint is an ordinary
  edge-pipeline backend; `encodeWav`; stdin on the process spawner; `setup` remembers the detector and its model path. **Measured on
  the Pi with a neural voice, and not with a person:** "hearth" detected 3 of 3, four sentences that merely sound like it (heart, hard)
  0 of 4, looser thresholds *worse* than the default; and an end-to-end run of a 17.6 s recording with four sentences not for it and
  then one command reached the recogniser exactly once. espeak-ng's robot voice never fires it. The same run read `get_throttled`
  `0x70000` — the load of sherpa, the helper and node together sags the supply. Whether
  it wakes for you is V4/V11/V12 in `docs/VOICE_TEST_PLAN.md`; until then it is built and measured, not verified.
- **The boot service, run for the first time, lost volume control.** `hearth.service` was enabled with linger and the Pi rebooted: it
  started, found the television, reached ModelPilot — and logged `Read volume: unsupported on this device — no wpctl, pactl or
  amixer`, because the unit was ordered after `sound.target` and the audio stack is a *user* service that was not ready. The boot probe
  withdraws what it cannot read and does not look again, so a box that booted correctly would have been deaf to "turn it down" until
  someone restarted it. The unit now orders itself after PipeWire and WirePlumber and, since ordering is not readiness, waits (at most
  40 s, and not at all on a box without `wpctl`) until a default sink *reports a volume* — the probe's own read; `wpctl status` is
  not enough, and `wpctl get-volume` is not either by exit code, since it exits 0 and prints `Translate ID error` while WirePlumber is
  down. A leading `-` lets it start anyway if the wait runs out. **The same reboot showed the supply:** `get_throttled` read `0x0` just
  after boot and `0x50005` (under-voltage and throttled *now*) while the service came up, and `0x50000` with nothing sagging a minute
  later — the sag is the start-up burst, not steady state, and a stop/start of the service, mic-only recording and the idle box all read
  clean. Not yet separated: the ring's LED rail against node's start-up. **Checked, indirectly:** with WirePlumber stopped, the fixed unit's wait ran for six seconds (14:51:18 to
  14:51:24 in systemd's own record) before the service started, where the unpatched unit started at once — and the Pi had not
  crashed, as first feared when it stopped answering mid-test: its uptime showed no reboot, and the loss of contact was this
  side's network. What is **not** seen: the service's own volume probe succeeding after that wait (a user journal that keeps only
  its last 215 lines had already lost it), and a real boot through the fixed unit.
- **A stranger's first minutes, run on a clean clone and a clean config.** The README's install path, followed to the letter on the Pi 3B
  in another directory with another launcher directory and another config directory (nothing of the real install touched): `git clone` 3 s,
  `sh tools/install.sh` 168 s, then `--version`, `setup`, `modelpilot status` and a question each answered in a second or ten — **185 s
  in all**, against M1's fifteen minutes. What it found: `setup`'s advice for "nothing turns speech into text" named only a LAN whisper
  server, when a stranger's first option is `--asr openai` or `--asr local`; the README did not say that the keys-free commands exist,
  that the first command waits ~8 s on CEC discovery, or that the install takes minutes. All three are fixed. What it did **not**
  test: a stranger — the person who runs the commands knows what they mean.
- **The wake word has aliases, because the transcriber does not spell a made-up word.** The first live run
  heard "hearth, turn off the light" as "Hard turn off light." and dropped it as not for us; the matcher accepted
  only the exact word. Known mishearings (`hard`, `harth`, `hart`, `heart`, `hurth`, `herth`) now stand in for
  "hearth" — but only as the **first word** of the utterance, after an optional "hey"/"ok", **and only with a command
  after it**: they are ordinary English, so "that is hard to say" and "I love you with all my heart" are still not
  for us, and "Hard." alone is not a request. The exact word still counts anywhere. A line taken by alias is marked
  `(taken as "hearth": heard "hard")`, so the next real misspelling shows up in the trace instead of in a dropped
  command. `HEARTH_WAKE_ALIASES=off` (or `--no-wake-aliases`) is strict; a comma list replaces the built-in one; the
  config file takes `wakeAliases`. This is a guess made from one sentence — whether it is enough is test V4 in
  [`docs/VOICE_TEST_PLAN.md`](docs/VOICE_TEST_PLAN.md), which is also new: sixteen things only a person speaking can show,
  each with the command, what to expect, what to record, and a table to fill in. STATUS, HANDOFF and the roadmap counts
  were brought up to date at the same time (STATUS still said 2026-10-04 and HANDOFF still said the software roadmap
  was finished).
- **`--stream-speech`: speak a reply sentence by sentence while it is still being written.** A splitter turns
  streamed words into sentences the moment a sentence is known to be over — a full stop at the very end of
  what has arrived waits, because `48.` may be the start of `48.2`; Chinese stops end a sentence at once;
  abbreviations, initials and closing quotes are handled; a line break is a break and markdown (`**Status:**`,
  bullets) is removed rather than read — and a queue speaks them in order, survives a sentence that fails, and
  can be cancelled. When the router picks a model that cannot stream (`claude-sonnet`, `gemini-flash`: `422
  streaming_provider_not_supported`) the same request is sent whole, once, and the refusal is remembered for ten
  minutes. Off by default. **Measured on the Pi 3B against the hosted service, six turns each way: the first
  word is spoken about 1.5 s sooner** (4.1 s against 5.6 s into the turn, both questions), **but it is not
  free** — each `espeak-ng` call costs about 0.45–0.5 s of audio-device open and close (1.71 s of speech took
  2.16 s, 2.72 s took 3.22 s; synthesis itself starts in 44 ms), so a reply spoken as three sentences carries
  about a second of small gaps that one call would not, and the turn as a whole did not finish reliably
  sooner. It pays on a long reply and not on "Yes, the TV is on". A persistent player fed raw audio would
  remove the gaps; that is not built. It does not make the agent interruptible: the microphone is still
  closed while it speaks, and talking over it needs echo cancellation. (My test also let the microphone hear
  the Pi speaking — `--no-wake` turns every sound into a command — which is why some runs show a second turn.)
- **A tool call's provider data is kept and sent back.** A provider can attach something to a tool call that
  only it understands — for Gemini through the hosted ModelPilot, `provider_metadata`, which turn two has to
  carry or the provider refuses the tool result. Hearth's client rebuilt the assistant message from `id`,
  `name` and `arguments` alone, so it would have dropped it on every tool loop and the second turn would have
  failed for exactly the provider whose calls need it. `ToolCall` and `ChatMessage` now carry `providerData`:
  whatever the service attached beyond the fields every client reads — on the call, inside its `function`
  object, or on the message — kept as received (streamed deltas merged by index) and sent back verbatim; a service
  that attaches nothing gets the plain OpenAI shape, byte for byte. Hearth does not interpret it. Five tests, both
  transports. `hearth modelpilot check` now sends the call back as received in its raw second turn and says when a
  call carried extras. **Then seen against the real Gemini, and it was needed.** Once the service let Gemini through again
  (it had sat `503 model_temporarily_unavailable` with the circuit `half_open` for hours), the first turn carried
  `provider_metadata: { gemini_thought_signature: <424 characters> }` on the call. Sent back as received, the second
  turn answered; sent back rebuilt from `id`, `name` and `arguments` — what this client did until that commit — it was
  `400 Function call is missing a thought_signature in functionCall parts`. `hearth modelpilot check` against
  `gemini-flash`: plain completion, tool call, tool result and Hearth's own client's tool loop verified, with the
  metadata kept and sent back; the streamed rows fail with the documented `422 streaming_provider_not_supported`
  (openai only), and the strict schema that Gemini rejected on 2026-10-16 now goes through.
- **"Is the Pi okay?" — a real tool, through the loop the hosted-service check proved.** The model could
  already read the volume and the TV's power through the router's tool loop; asked how hot the Pi was it
  said it could not know, because nothing could tell it. `get_host_status` (read-only, linux only) reads
  CPU temperature, `MemAvailable` (what can be allocated, not what is merely free), load, uptime and the
  `vcgencmd get_throttled` bits decoded — under-voltage and throttling *now* and *since boot*. A field it
  could not read is `null` and named in `unreadable`; the description tells the model never to guess one.
  It is a tool and not a capability on purpose: there is no goal to plan and nothing to read back. On the
  Pi, asked through the hosted ModelPilot, it answered 62.3 °C and 616 MB free where `vcgencmd` and
  `/proc/meminfo` read 61.2 °C and 641 MB a moment later — and, asked about the power supply, said it
  looked fine now but that undervoltage had been detected since boot, which `0x50000` confirmed: this Pi
  browned out again at some point after reading `0x0` that morning. Not yet explained.
- **`hearth modelpilot check`: does this Hearth work against a real ModelPilot, end to end?** Asks, in order:
  the catalogue, a plain completion, an SSE stream, a tool call, the tool's result sent back under its id, a
  streamed tool call merged by index, then **the same tool loop through Hearth's own client** — streamed and
  not — a cancelled stream followed by a request, and `--runs N` for success rate and latency. Against the
  hosted service from the Pi 3B the acceptance loop (tool call → run it locally → result → answer) verified
  both ways on `openai-mini` and `auto`, 20/20 repetitions each way, median 3.6 s plain and 2.9 s streamed.
  What it learned that a raw request would not have: `claude-sonnet` and `gemini-flash` refuse streaming
  (`422 streaming_provider_not_supported`, openai only) so streaming cannot be assumed for whatever `auto`
  picks; `gemini-flash` rejects a tool schema carrying `additionalProperties` and reports `routable: true`
  while answering `model_temporarily_unavailable`; and the checker's own first version judged `auto` as if it
  were a catalogue entry — `auto` is "any routable model". The key is never printed and a service that puts it
  in an error body is redacted. [`docs/modelpilot-integration.md`](docs/modelpilot-integration.md), "Checking a real service".
- **`sh tools/install.sh` puts `hearth` on the command line.** The first person to log in to the Pi
  and type `hearth` got `command not found`: the CLI was only ever a path into a checkout. The installer
  builds it and writes one launcher, `~/.local/bin/hearth`, that puts Node first on `PATH` (so it also
  works from `ssh host ~/.local/bin/hearth …`, which reads no profile), loads `~/.config/hearth/env`
  into the process (keys never on a command line), and runs the build. It adds one line to
  `~/.profile` if `~/.local/bin` is not on `PATH`, installs pnpm under `~/.local` if missing, needs no
  `sudo`, and `--uninstall` removes only a launcher it wrote. A shell that was already open still says
  `command not found` until `. ~/.profile` or a new login — the README now says so, and gives the whole
  install-to-first-command path in order, with every command. Its five tests run the script under `sh` in
  a throwaway HOME with a stand-in `node`, so they run on Linux (CI, the Pi) and are skipped on Windows;
  `pnpm test` there is five short of the Linux count.
- **Re-running `hearth setup` no longer switches listening off.** Found the first time it was
  re-run on the Pi, to add `--modelpilot official`: from a shell that had not sourced
  `~/.config/hearth/env` it printed "No boot service yet: it would have nothing to listen with" and
  wrote `voice: false` over a working box. The hosted-transcriber key was judged by that shell's
  environment alone; it now also counts when `TV_AGENT_API_KEY` is already in the 0600 file the
  service reads. Restored on the Pi by re-running setup with the file sourced.
- **`hearth setup --modelpilot official|local|off` remembers the choice.** It goes in
  `config.json` (`modelpilot`) and comes back as `MODELPILOT_TARGET`, so after setup a plain
  `hearth "…"` — and the service — uses that ModelPilot with no flag; flag and environment still
  win. Only the *name* is stored: the two keys stay in the 0600 env file, whose template now
  names `MODELPILOT_OFFICIAL_API_KEY` and `MODELPILOT_LOCAL_API_KEY`. A `MODELPILOT_TARGET`
  that is not a name is ignored with a warning rather than obeyed.
- **The hosted service fixed what the first live run found, and re-probing confirmed it.** A
  malformed body is now `400 invalid_json` (was 500), an unknown model `404 model_not_found`
  (was a 422 that read like a policy failure), and a rejected `reasoning_effort` is
  `400 unsupported_reasoning_effort` with the model and its `supported_values` (was a 502
  that discarded the upstream reason). Still open on their side: trivial replies take 4.0–4.3 s
  with about 33 completion tokens of default reasoning against a declared 1400 ms. The accepted
  list includes `none`, which measured 4.2 s and 29 tokens against 5.1 s and 88–125 with the
  field unset (three runs each); `MODELPILOT_REASONING_EFFORT=none` to use it.
- **Shadow no longer makes the household wait.** Measured against the hosted ModelPilot, a plan
  took 5–8 s (twelve runs: ok at 5.1–7.3 s, two of six default-setting calls hit the 8 s
  timeout), and shadow awaited it before returning the local plan it was always going to
  return — so every goal the local planner could not close, which on a voice assistant is
  every question, was answered seconds late to produce a log line. The planner now answers
  with the local plan at once and finishes the call behind it; `settled()` waits for it,
  `blockingShadow` restores the old behaviour for a measurement run, and `--compare` reads
  its records after they land. `reasoning_effort: low` (accepted where `minimal` is not)
  measured no clear win: median about 5.9 s against 6.2 s with the field off, six runs each,
  one Pi, one afternoon — so it stays off.
  Because nobody waits in shadow, the CLI also gives the call 15 s there (8 s in enforce, where
  someone does; `MODELPILOT_TIMEOUT_MS` overrides) — two of six calls had just hit 8 s and lost
  their record. A one-shot command now waits for that call before it exits, so its line is
  logged; the answer is printed first.
- **First live run against the hosted ModelPilot found two faults, both fixed.** Conversation
  through the router answered ("Paris."), but every *plan* came back `502 All eligible providers
  failed: Provider returned HTTP 400`. Replaying the request with curl isolated it:
  `reasoning_effort: "minimal"`, which September's providers dropped or accepted and the
  hosted catalogue's current model (`openai-mini`) rejects; the identical body without it
  returned a plan. It is now opt-in (`MODELPILOT_REASONING_EFFORT`), so a default install
  plans against the hosted service. And `--compare` had told the user "the local planner
  closed it" over that very failure — a missing shadow record was read as "nobody was asked",
  but a failed call records nothing either — and a second run repeated it over a mock
  model's unusable answer, since a shadow planner returns the local plan whoever it asked, so
  the plan's own source proves nothing. It now says what it knows: the other side gave no
  usable suggestion, or neither side recorded one and it cannot tell why; the second
  service's own telemetry is tagged `other` so its failures show. With the field off, a plan
  against the hosted service came back `ok` in 6–8 s at about 1/30 of the baseline cost
  (single runs, not a benchmark).
- **Two ModelPilots, by name.** `MODELPILOT_OFFICIAL_API_KEY` and `MODELPILOT_LOCAL_API_KEY`
  (each with an optional `_BASE_URL`; defaults are the hosted service and `127.0.0.1:8000`) let
  the hosted service and the Pi's own copy sit side by side instead of taking turns in one
  slot. `--modelpilot official|local|off` chooses; `hearth modelpilot status` probes both and
  reports `verified` only when the service answers **and** accepts that key — a 404 from the
  models route is `unverified`, because the unauthenticated 404s seen from the hosted service
  proved nothing about a key; `--compare` asks the other one the same goal in shadow and logs
  whether the plans agreed, without running it or waiting for it. A named target without its
  key is off and names the missing variable rather than borrowing the other's. The hosted one
  has not been probed with a real key yet.
- **`hearth` on a Pi can use ModelPilot** — `MODELPILOT_API_KEY` (and optionally
  `MODELPILOT_MODE`, `_BASE_URL`, `_MAX_COST`, `MODELPILOT_CHAT`, `MODELPILOT_MODEL`) in
  `~/.config/hearth/env`. Until now only the television's boot sequence had it, so a Pi that
  could hear a question had nothing to ask. With a key and a mode other than `off`: goals
  the local planner cannot close are planned by ModelPilot (re-validated and read back
  locally; `shadow` by default, `enforce` to run its plan), questions that are not device
  goals go to the router as a chat completion with `model: "auto"`, and each finished plan is
  reported to `/v1/feedback`. Without a key nothing here runs and nothing leaves the box. The
  wiring is one function shared with the television host (`createModelPilotWiring`, moved
  out of `boot.ts`). Two things found by building it: a planner that sees every sentence
  answers a question with a plan of no steps, which the voice loop used to read as "nothing
  to do" — it now hands a freeform goal with no steps to conversation; and the conversation
  client is sent **without streaming**, because the service rejects `stream: true` and a fake
  that answered it with a plain body showed the failure: an empty reply, no error. Each
  question costs two round trips (about 3 s each against production), which a gate in front —
  the Jev gate in the voice design — would halve.
- **ModelPilot itself, on the Pi.** Its Python reference implementation (the README's "no
  provider key required" quick start) installed in about 4.5 minutes on a Pi 3B and runs at
  ~75 MB as a `systemd --user` service on loopback, with a random on-device key in a 0600
  file. Seen from `hearth`: 401 without the key, the catalogue with it, the routing
  extension on a `model: "auto"` completion, `/v1/feedback` accepted, `stream: true` a 400,
  and a device command still done and read back locally. It cannot *answer* yet: with no
  provider configured the catalogue is three mock models that echo the prompt and whose
  plans come back `unusable_output`. See [`docs/modelpilot-integration.md`](docs/modelpilot-integration.md).

- **Hearth has a face and a voice you can change** — the Avatar and Voice tabs of
  `hearth lab`. Six faces (orb, robot, cat, owl, fox, ghost) drawn in SVG, with an
  expression for every state the status ring can be in, in the ring's own colours: the
  face and the ring are two views of one fact. The face **follows the real Hearth**:
  each ring state change is also written to a small file on the runtime tmpfs and the
  lab streams it, so the face is hearing when the box is hearing, from whichever
  process owns the ring. 141 espeak-ng languages and accents × 16 timbres, with speed
  and pitch, a filter, a sample sentence per language and "surprise me"; both are
  saved to `config.json` (`avatar`, `ttsVoice`, `ttsSpeed`, `ttsPitch`) and the voice
  app speaks with the saved voice. A voice name is validated before it reaches an
  `espeak-ng` command line, a bad saved one is reported and ignored rather than
  leaving the box mute, and the text always follows `--`. Checked by photographing
  the Pi's screen: the avatar and voice tabs render, and "done" is a smiling cat with
  a green halo. What this is not: the voices are all plainly a machine. Neural ones were
  **measured on the Pi 3B and are too slow to speak a reply**: Piper English takes 4 s
  to make 2.4 s of speech (real-time factor 1.7), Piper Mandarin 7 s for 2.6 s (2.7),
  Kokoro with its many speakers 31 s for 2.1 s (14–15); each run also paid ~20 s to load
  the model. Melo's int8 model would not load. So espeak-ng stays the voice on this
  board, and a neural one means a TTS server on the LAN, a Pi 4/5, or cached fixed
  replies. See [`docs/avatar-and-voice.md`](docs/avatar-and-voice.md).

- **The status ring shows all the work, and is still when there is none.** Until now
  the ReSpeaker ring painted four answers (green, amber, red, violet) and a dim blue
  "listening"; everything before an answer — the model loading, a voice heard, words
  worked out, a plan, a command on the HDMI bus, the box talking — happened in the
  dark, and on 2026-10-14 "the lights don't change" could not be told from a broken
  ring. The rule is now **moving means work is happening, still means nothing is**:
  seven moving states (`loading`, `hearing`, `recognizing`, `thinking`, `acting`,
  `speaking`, `error`), each with its own colour and motion, the four answers held
  still for 2.5 s so they can be read (and not clobbered by the voice loop asking for
  "ready" a moment later), and a resting state that never moves. Driven by the
  speech pipeline's own events (it now reports `pipeline_loading`, `speech_started`
  and `speech_ended`), the agent's tool calls, the reply being spoken, and — for
  `hearth cec …` and `hearth lab` — each CEC command and its verdict, with the same
  honesty as everywhere else: a TV that accepted standby and stayed on is red, a
  message with nothing to read back is amber. `hearth ring demo` walks every state
  with what it means, to see the lights without running anything else. See
  [`docs/status-ring.md`](docs/status-ring.md). Found while checking it on the Pi:
  switching the LED rail on is itself enough to make this supply dip once ("Undervoltage
  detected", four seconds, on a cable that otherwise reads `0x0`); the rail then stays
  up through every animation without another.

- **Hearth can switch the television on and off over CEC** (`tv_power_on` /
  `tv_power_off` skills; English and Chinese: "turn off the tv", "關電視", "打開電視").
  A box beside the TV — a Pi on one of its HDMI ports — is not the TV, and the set
  it answers to at CEC address 0 is a real device with its own power state, which
  the runtime had skipped as "internal". The CLI now attaches `tv.power.on`,
  `tv.power.off` and `tv.power.status` to the `tv` node (`remoteTv`); a TV host
  does not, because a Tizen set must not try to put itself in standby. Each goes
  through the same plan → policy → execute → read-back as a console: `verified` only
  if the TV then reports the state itself, `failed` if it accepted the message and
  stayed on, `unverified` if it never answers. Wake is `<Image View On>`
  (`CecTransport.imageViewOn`, optional), not `<Set Stream Path>` at the TV's own
  address. **Read back from the real set 2026-10-14**: `hearth "turn off the tv"` →
  the TV reporting `standby`; `hearth "turn on the tv"` → `on`.
- **`tools/pi-selftest.sh`** — everything on the Pi that can be checked without a
  person in the room (`--tv-power` also switches the TV off and on): the sink volume
  by write and read-back, Hearth's own sentences against ground truth, the CEC
  adapter, the TV's power state, the recogniser, and the whole voice path —
  speech → recogniser → wake word → agent → CEC → reply — with a WAV file played in
  as the microphone (`HEARTH_AUDIO_DEVICE=file:…`, paced to its own clock so the
  gated listener behaves as it does for a person). Each line says how it is known;
  what only an ear or an eye can settle is listed as `NEEDS-PERSON`, never guessed.
  `tools/pi-record-voice.sh` records the three spoken commands in your own voice for
  it to use. What the first run found: the typed paths all verify, and **the small
  bilingual model cannot read `espeak-ng`** ("hearth, turn off the tv" → "经历"), so
  the spoken path could not be exercised with a robot voice and says so rather than
  failing for a reason that is about the synthesiser. The microphone also did not
  hear the TV's speakers at all (+0.0 dB), so a speaker-to-microphone loop is not a
  usable test here.

- **`hearth lab` and `hearth cec` — send any HDMI-CEC command and see what the bus
  did.** A window on the Pi's own desktop (a small local web app, nothing to build,
  zero dependencies) with a button for every CEC command, a **Diagnose** button
  that walks the layers from the cable up and stops at the first one that is not
  working, a raw `cec-ctl` box, a live bus monitor, a microphone level meter with
  playback, a speaker test, and a "Hearth's view" button that runs Hearth's own
  transport so its answer can be set beside the raw bus. `hearth cec <command>`
  is the same set in a terminal. Every result carries the exact `cec-ctl` line,
  the raw output, and a verdict that separates the cases that all look like "the
  TV does not respond" — reply, sent, no-reply, not-acknowledged, feature-abort,
  unconfigured, error — and a command with a state to read back (standby, wake,
  the power keys) ends with the read-back, `verified` only if the TV itself said
  so. Served on 127.0.0.1 behind a random token; `--listen lan` opens it to the
  network and keeps the token. It exists because on 2026-10-14 the TV looked dead
  and nobody could say where. What was learned, not just added:
  - **a rebooted Pi's CEC adapter is unconfigured** (`Logical Address Mask:
    0x0000`): every transmit prints "Adapter is unconfigured" and gets no answer,
    and `cec-ctl` exits 0. The I/O walk-through script did not claim an address and
    reported "TV answers on CEC: FAILED" about a TV that answered the moment
    `cec-ctl --playback` ran. Fixed in the script; the lab claims one and says so;
  - **the Titan OS set accepts CEC standby and wake and reports both back**, about a
    second each (2026-10-12, over the bus, nothing installed on the set) — the
    question 2026-10-05's report left open. It aborts `<Give Audio Status>`, so its
    volume cannot be read back over CEC and a volume key is `sent`, not `verified`;
  - `cec-ctl --monitor` needs root even to listen; the lab tries `sudo -n` once and
    otherwise says what to type;
  - Chromium on the Pi's Wayland desktop exits with "Missing X server or $DISPLAY"
    unless given `--ozone-platform=wayland` (`--ozone-platform-hint=auto` did not
    help);
  - **Hearth cannot yet turn the TV on or off by voice**: it treats the Pi as the
    television and uses CEC only for devices past it, so "turn off the tv" is not
    understood even though the bus has just been shown to do it. The lab shows the
    gap from both sides; closing it is the next piece of work.
  See [`docs/cec.md`](docs/cec.md).
- **`--asr local`, `--serve`** — the voice loop listens through the on-box recogniser
  (`hearth --voice --asr local --leds --wake hearth --serve`), with the microphone
  gated shut while the agent thinks and speaks so it cannot hear itself.
  `--serve` keeps the process alive when there is no terminal: a service's stdin is
  /dev/null, which ended the command loop at once, so the unit `hearth setup` wrote
  could never have stayed up. `hearth setup --asr local` copies the model paths
  (never the key) into the unit.

- **Edge speech-to-text** — `hearth stt`, `hearth stt bench`, `packages/edge-voice`,
  `adapter-linux/src/stt`. Microphone → VAD → offline recogniser → a normalised
  `Transcript`, with every stage an interface and the engine chosen by
  `HEARTH_STT_BACKEND`. sherpa-onnx is the first backend, driven as a long-lived
  child process over its websocket server rather than as an addon, because this
  repo carries no runtime dependencies and the prebuilt aarch64 release has the
  server in it. The benchmark runs the same recordings through any backend and
  reports expected against actual, character error rate, real-time factor,
  end-of-audio latency and the engine's own resident memory, as JSON and CSV;
  a recording that has not been made yet is `missing_audio`, not a failure. The
  dataset *format* is in `bench/stt/`; the recordings are not, and none were
  fabricated. **Run on the living-room Pi 3B (small bilingual zipformer, int8)
  and not yet heard speaking.** On clean power (`get_throttled` = `0x0` before,
  after and between runs, no under-voltage in the kernel log; 2026-10-12, over
  the model's four bundled human clips, five passes through one server): the
  server holds 111–115 MB resident and does not move across 20 utterances; it
  takes 16–20 s to load; it decodes at real-time factor 0.43–0.48; and the final
  text arrives 0.26–0.39 s after the audio ends (p95 391 ms). The first run,
  six days earlier, had read `0x50005` throughout — a USB cable that could not
  carry the board's current — and showed RTF 0.79–0.94 and 0.5–0.7 s: about
  twice as slow, and a reminder that an inference number taken while the board
  throttles is a number about the cable. What was learned, not just added:
  - the server's `is_final` is set by its *endpointing* on a segment
    mid-utterance, not at the end of the stream. The first backend treated it as
    the end, and `finish()` took 1 ms on real speech where a probe had seen
    500 ms. Only the `Done!` frame ends an utterance, and an utterance's text
    is its segments joined;
  - a robot voice (`espeak-ng`) is not a test set: six synthetic TV commands
    came back mostly wrong while the model's own human clips came back sensible,
    which is a statement about the synthesiser;
  - end-to-end from the last word is the server's tail decode (~0.3 s) plus the
    VAD hangover (0.6 s) — about 0.9–1.0 s, the sum of two measured parts, right
    at the 1 s goal with neither knob turned;
  - the VAD is an energy gate, because a neural one needs an ONNX runtime inside
    Node. It cannot tell a television from a person.

  `HEARTH_WAKE_WORD_ENABLED` and `HEARTH_AUDIO_PREPROCESSING_ENABLED` are
  accepted and say that nothing implements them yet. `IntentRouter` and
  `AiTaskClient` (solved / escalate) are interfaces with no implementation.
  See [`docs/edge-voice.md`](docs/edge-voice.md).

- **`hearth report`** (`apps/cli`) — the Hub's half of the Hearth Report. Probes
  the box, discovers the room over HDMI-CEC, puts the four P0 scenarios through
  goal mode and prints one Hearth Report section, through the same
  `collectDeviceReport` / `deviceReportToMarkdown` the television hosts use, so
  a report from a Pi beside the TV and one from the TV itself are the same
  shape. stdout is the report and nothing else; the room, the probe notes and
  where to send it go to stderr. Gated steps run only with `--yes` and are
  otherwise *declined and recorded*; the probe writes only with `--writes`.
  No model is involved — a report that changed with whichever LLM was reachable
  would be a report about the LLM.
- **The CLI now wires HDMI-CEC into the agent** (`apps/cli/src/room.ts`): the
  same `discoverRoom` → `attachTransports` sequence `@hearthkit/host` runs for a
  television, so `hearth --platform linux "play ps5"` on a Pi reaches the
  console. `--no-cec` leaves the bus alone; `--cec <device>` picks the adapter;
  `--room demo|empty|stored` seeds the room. No `/dev/cec0` costs one failed
  `cec-ctl` call and one note.
- **The Linux adapter names the box** (`adapter-linux/src/host.ts`): model from
  `/proc/device-tree/model`, distribution from `/etc/os-release`, kernel from
  `uname`, SoC vendor from the device tree's `compatible`. A report headed
  "Raspberry Pi 3 Model B Rev 1.2 — linux Debian GNU/Linux 13 (trixie) ·
  6.18.50-v8" can be compared with the next one; the previous heading carried
  the *Node* version in the `osVersion` field.

- **`hearth setup`** (`apps/cli/src/setup.ts`): look at the box once — Node,
  audio backend, `cec-ctl` + `/dev/cec0` + the video group, microphone,
  `espeak-ng`, ReSpeaker ring — say what `hearth` can do here and which single
  `apt install` would change each ✗, and write `~/.config/hearth/config.json`.
  The config sits underneath the environment (flag > env > config > default),
  so plain `hearth "mute"` drives the box afterwards. When the box can listen
  it also writes a `systemd --user` unit with Node's absolute path pinned,
  because a service has no `.profile` — the first Pi report lost its Node to
  exactly that. Installs nothing.
- **The CLI answers plan-first** (`apps/cli/src/voice-loop.ts`, `answer()`):
  the routing the television shell applies with `?plan`. A goal the
  deterministic planner knows is planned, executed and read back with no
  model; only what is not plan work costs a model call. Found by the
  scripted-microphone test, not in a living room: `agent.run()` alone never
  emits a `plan:step`, so a spoken "turn it down" set the volume and left the
  ring on white.
- **The voice loop waits for the turn before reopening the microphone.** It
  did not, so the next five-second window would have recorded the agent's
  own spoken reply and sent it to the transcriber — the box talking to
  itself, at a per-request price — and a second "hearth" during a long step
  got a "Yes?" over the first answer. The reply is now spoken to completion
  as part of the turn.
- **The ring listens dimly** (`idleBrightness`, 3/31 ≈ 10% by default):
  `listening` is the state a room sees all evening, every quiet window being
  another one; the four outcomes keep full brightness because they are meant
  to be noticed.
- **`--asr openai`** and a key that stays out of files people read: shorthand
  for `https://api.openai.com/v1`, key from `TV_AGENT_API_KEY` only; setup
  copies it to `~/.config/hearth/env` (0600) and the unit reads that through
  `EnvironmentFile`, so neither `config.json` nor `systemctl cat` ever shows it.
  A box with a hosted transcriber and no key does not start listening.
- **A silence gate in the Linux voice pipeline** (`silenceThreshold`, 0.01 of
  full scale ≈ −40 dBFS by default): each recorded window is measured and the
  quiet ones are dropped before transcription, shown as `🎤 (silence …)`.
  Without it a hosted transcriber would be sent an empty room every five
  seconds — a bill, and a privacy model nobody should have to accept. `rmsOfWav`
  walks the RIFF chunks rather than assuming byte 44, and anything that is not
  16-bit WAV passes through unmeasured.
- **An attention word** (`--wake <word>`, default `hearth` once a box can
  listen): only an utterance containing the word reaches the agent; the rest
  is transcribed and dropped, and the word alone gets a "Yes?". Named an
  attention word rather than a wake word on purpose — audio still goes to the
  transcriber; this filters the transcript. Chinese words and punctuation work.
- **The first Hearth Report from beside a television**
  ([`docs/platform/reports/pi3b-titanos-mt9620.md`](docs/platform/reports/pi3b-titanos-mt9620.md)):
  a Raspberry Pi 3 Model B next to a **Titan OS set on a MediaTek MT9620** —
  the first Titan OS television this project has touched, from the bus, with
  nothing installed on it. 12 ok on the Pi, volume verified through PipeWire,
  no inputs and said so, bus holding only the TV (`Philips`, CEC 1.4).
  `tools/pi-first-report.sh` is the run, logged end to end; `tools/pi.ps1`
  drives it from Windows.

### Fixed

- **The report no longer credits the Pi with the television's keys and applications (2026-11-19).** The first
  `hearth report` on the Pi with the new provider lines said `performed by this box (adapter:linux): press a remote
  key, launch an application`. Neither is true of the television: the Linux adapter's key injection throws
  `unsupported` and says so through `isAvailable()`, and the applications it can launch are the Pi's own. The boot
  probe only reads, so it never withdrew either. The report now asks the adapter whether it can press keys and
  writes `nothing — key injection is not available on this box` when it cannot, and marks the applications as
  `installed on the box, not the television's`. The probe itself is unchanged: on Android the same flag follows a
  service the user may switch on later, so it is not a reason to withdraw a capability at boot. 1453 tests.

- **A "yes" heard as Russian (2026-11-13).** The owner's third session, the first with a person answering a
  question. "Volume up" and "volume down" were skills now and ran, verified, in 15 and 14 s; three turns and no
  capture overrun. Then "switch to HDMI 3", the question, and the owner's "yes" — which the recogniser wrote as
  `есть`. No language is named to it, and a second of audio is almost nothing to detect one from. `есть` is not an
  answer, so the question was dropped, the word went to the model, and the model answered in Russian; the "hearth
  yes" a minute later found no question waiting and was answered in Russian too. Nothing was switched, which is
  the part that held. Two changes: while a question waits, the recogniser is told the language it was asked in
  (`languageHint`, asked per recording; nothing is named otherwise), and an utterance that is neither an answer
  nor a sentence a skill knows no longer throws the question away — it is asked once more, "Sorry — yes or no?",
  and only a second miss drops it. A command a skill knows still replaces the question at once. Not yet heard
  with a person; whether the hint makes a short "yes" come back as `Yes` is the service's to show. 1397 tests.

- **"Volume up" is a sentence Hearth knows (2026-11-13).** The owner's second live session: "hearth, volume up",
  heard correctly both times, and neither time acted on. No trigger knew the phrase — the list had "louder" and
  "turn it up" — so the sentence went to the model, the model proposed `set_volume(32)`, the recogniser's
  confidence was under the bar, and the spoken-text gate refused it; 29 s and 28 s a turn to be told to say it
  again. "Set volume to 35" then worked in 12 s, verified, because that one was a skill. The gate did what it is
  for; the list was missing the most ordinary way to ask. `louder` and `quieter` now take volume up / down, turn
  the volume up / down, turn up / down the volume, raise / lower the volume, 音量大一點 / 小一點, 音量調大 / 調小,
  音量調高 / 調低, 聲音大一點 / 小一點; and "volume up to N" / "volume down to N" are `set_volume`, ahead of them, so
  a level that was named is not taken for a step of ten. The same session ended with the capture overrun fixed in
  the entry below, on the build before that fix. 1394 tests.

- **The box no longer goes deaf after one slow sentence (2026-11-13).** The owner's first live sentence of the
  day was heard, answered — and then `listening stopped — arecord stopped capturing from "default": overrun!!!
  (at least 6744 ms long)`, `xrun: prepare error: Input/output error`. The recogniser had taken 12.8 s. The
  microphone was read on demand, the pipeline does not ask for audio while it waits for a transcript, so the pipe
  filled, `arecord` overran, could not restart the ReSpeaker's driver, and exited. Every replay from a file had
  passed, because a file does not overrun. `arecord` is now drained continuously whatever the consumer is doing,
  and only the newest two seconds of unread audio are kept — what piles up during a turn is the room while nobody
  is listening, which nothing wants. Tested with a process that keeps writing while the consumer is away; the fix
  has not yet been through a slow recognition with a person at the microphone. 1392 tests.

- **The wake word's own tail is no longer taken for the command (2026-11-13).** The unexplained result of the
  day before — the same clip heard whole at the start of a file and cut to 800 ms behind five seconds of silence
  — was a pause. The detector answered 0.2 s earlier in the second case, so the 800 ms it asks to have replayed
  held the end of "hearth"; the comma after it outlasted the voice detector's 600 ms of patience; and the result,
  about 200 ms of sound, went to the recogniser as the one command a wake word allows. It came back `hearth sweet
  heart` and `Barth Swing`, the model went looking for an app by that name, and "switch to HDMI 3" was never
  listened to. Anyone who says the word, waits a beat and then speaks would get this. Now the first utterance
  after a detection that is no longer than `wakeTailMs` (900 ms: the detector's trailing quiet and at most ~300 ms
  of sound) is dropped without being recognised or uploaded, the window is opened again in full, and the terminal
  says `only the wake word so far — still listening for the command`. An utterance after the host arms the
  pipeline is not subject to it — "yes" is short and is an answer. It is a threshold on a duration, so a one-word
  command barked straight after the wake word could be mistaken for a tail; if that is seen, the window is still
  open and the number is an option. Replayed on the Pi with the file that showed it: the tail was dropped, `Switch to HDMI 3` was heard whole, and the set switched after a spoken yes. 1387 tests.

- **A one-shot command on a box with the voice on exits again (2026-11-13).** `hearth "switch to HDMI 4"` on the
  Pi answered in eight seconds and then sat there until it was killed, six minutes later. The config has the voice
  on, so the listener starts loading its models (10–20 s on a Pi 3B) while the typed command runs; the command
  finishes first and stops the pipeline, which closed an input that had not been opened yet — and when the models
  finished loading, the pipeline opened the microphone anyway. Behind a shut gate no chunk ever arrived to notice
  it had been stopped. A pipeline stopped during loading now never opens the input, closes what it loaded, and
  says `pipeline_stopped` without ever having said `pipeline_started`. 1383 tests.

- **A Chinese reply is spoken in Mandarin, not spelled out in English.** Heard from the room on 2026-11-10 while the
  replay ran: every Chinese answer came out as "Chinese letter, Chinese letter, …", because with no `-v` espeak-ng
  speaks English and names each character it cannot say, and the box had no voice configured. The model chooses the
  language per sentence, so the voice now follows the sentence: Han characters in it and no chosen voice → `cmn`;
  a voice the owner chose is kept for everything (`voiceForText`, `adapter-linux/src/tts-voices.ts`). The espeak-ng
  voice is still robotic by construction; `--tts modelpilot` is the way to a natural one. 1320 tests.
- **What `hearth setup` wrote to `config.json` reached the parser and nothing else.** The keyword spotter's model path, among others, is read where
  the listener is built, from the environment alone, so a Pi that setup had configured for `--wake-detector kws` refused to start with
  "HEARTH_KWS_MODEL_PATH is not set" — the setting was in the file it had just been told to trust. `main.ts` now builds the config-under-environment
  settings once and hands the same object to everything that reads them. Found starting the Pi by hand for the first spoken command to a television.
- README's HDMI-CEC status row still said "no real bus has run it", three weeks
  after one had.
- The first Pi report was wrong about the Pi twice. `voice.engines: none
  detected` — core's detection looks for browser speech APIs, which a Node
  process never has; `runDiagnostics` now takes a `speechEngines` provider and
  the CLI supplies the Linux adapter's own (`arecord`, `espeak-ng`), and
  `hearth report` wires the voice pipeline so the adapter goes looking even
  without `--voice`. `navigation.available: enable the accessibility service`
  — an Android instruction on a Raspberry Pi; the hint now appears only when
  the adapter has a `requestSetup` to point at.

## [0.3.0] - 2026-10-04

The first transport past the television, and the first real room. HDMI-CEC
read a real bus from a Raspberry Pi 3B beside an HKC television; the Linux
adapter learned to hear through a ReSpeaker array and to say plainly what it
cannot do; the Tizen path ran on its first real set. Minor, not patch: a new
package (`adapter-cec`) and new capabilities, no HAL break.

### Added

- **HDMI-CEC, the first transport past the television** (`packages/adapter-cec`,
  [docs/cec.md](docs/cec.md), roadmap task 7). Everything until now reached
  exactly one device, where "did it work?" is answered by asking the object that
  just did it. A console on HDMI2 has its own power state, its own name, and its
  own ways of ignoring you — so it is the first real test of the claim this
  runtime is built on.
  - A **message-shaped `CecTransport`**: six methods, each named after the CEC
    message it sends. `wake()` resolving means the *bus accepted*
    `<Set Stream Path>` and nothing more; an interface that called itself
    `turnOn(): Promise<void>` would invite exactly the reading this project
    exists to refuse.
  - An **`hdmi_cec` discovery source** that derives the HDMI port *and the parent
    hop* from the physical address — `3.1.0.0` is on port 1 of the device at
    `3.0.0.0`, which is how an AVR with a console behind it announces itself, and
    it is the `parentId` the Device Graph has had a field for since before
    anything could fill it. Devices are identified by physical address, not
    logical: logical addresses are reallocated when devices come and go, and a
    console that is address 4 today can be 8 tomorrow. The logical address is
    used for the type only where the spec is unambiguous (0 is a TV, 5 is an
    audio system) — a playback device stays `unknown`, because a console, a
    Blu-ray player and a streaming stick all take a playback slot and which one
    depends on who plugged in first.
  - **Power that can finally be verified.** `<Give Device Power Status>` is the
    first read that can speak for a device other than the TV, so the writes
    verify by read-back against it. The four outcomes then come from the
    hardware: the console says `on` → `verified`; it woke and never answers →
    `unverified`; the bus accepted the message and it stayed asleep → `failed`;
    there is no CEC here → `unsupported`, withdrawn, never offered again. One
    goal, one plan, four buses, all four pinned by name.
  - **A mock bus that misbehaves on purpose**, following `perception-mock`: a
    device that never answers the power question, one that accepts
    `<Set Stream Path>` and stays in standby, and a platform with no bus at all.
    A mock that only behaves well is a mock that agrees with you.
  - `discoverRoom(platform, { sources })` lets a host wire a transport in without
    core learning what a CEC bus is.
  - **A real bus has now read this** — see the 2026-09-16 entry below; what it
    has still never done is report `verified` for a device other than the
    television, which needs a second device on the bus. The Android API is
    `@SystemApi`, Tizen and webOS expose none, so an absent transport remains
    the *normal* case.
- **A Linux CEC transport over `cec-ctl`** (`createLinuxCecTransport`), which is
  the only implementation of `CecTransport` a person can verify without a signing
  agreement: a Raspberry Pi has `/dev/cec0` and `apt install v4l-utils`. It
  follows the same shape as that adapter's audio backends — every shell call
  through an injectable `Runner`, pure parsers testable without hardware. Two
  operational facts are encoded because they cost time otherwise: an adapter must
  **claim a logical address** before it can transmit at all (a fresh `/dev/cec0`
  has none, and every `--to` fails with "Device has no logical address"), so the
  first transmit configures once and `configure: false` exists for a box where
  another daemon owns the adapter; and **CEC is slow**, so the runner waits 15
  seconds rather than the 5 that is generous for `pactl`. A NACK is a failure and
  not a device that happens to be off — nothing answered at that address.
- **`tools/verify-cec.mjs`**, because the parsers are tested against fixtures
  written from `cec-ctl`'s documentation rather than recorded from a device, and
  the repo says which of those it is. On a machine with an adapter it scans,
  reads power status, runs the discovery source, optionally wakes a device with
  `--writes` and puts it back, and prints the raw output beside what the parser
  made of it plus a transcript ready to paste in as a fixture. It reports how
  many devices answer `<Give Device Power Status>` at all, since *only those can
  ever report `verified`* for a power change. With no adapter it says which of
  the three reasons applies and exits 0 — not owning a Pi is not a test failure.

- **`?cec=mock` in the dev harness**, so the living-room story is visible in a
  browser rather than only in tests: a console, an AVR and a streaming box behind
  that AVR, *discovered* rather than declared, and 「我要打 PS5」 then wakes the
  console over the bus, verifies it with a power-status read-back and switches
  the TV to the port the graph says it is on. It is named `mock` out loud,
  because a demo quietly pretending to be hardware would be the exact dishonesty
  this runtime exists to refuse. The AVR in it never answers
  `<Give Device Power Status>`, so the `unverified` answer is reachable too.
- **`AgentOptions.capabilities`** — the extension point `tools` was missing a
  half of. A tool is what the *model* may ask for; a capability is what the
  *planner* may reason about, with its preconditions, risk level and
  verification. A transport that registered only tools would be invisible to goal
  mode, and one that registered only capabilities would produce a plan nothing
  can execute.
- **`cecTargets(graph, found)`** joins what CEC saw to what the room already
  believes, keyed by the **Device Graph node id** rather than the CEC address. A
  console someone registered by hand is `ps5`; CEC knows it as `2.0.0.0`; a skill
  resolving 「我要打 PS5」 looks for the former. Registering capabilities under the
  address would produce a plan for a device the goal has never heard of — every
  step correct, the whole thing useless.
- **`DeviceTransport`, and a host wires one in a line.** Reaching devices past
  the television was six steps in the right order — build a source, pass it to
  `discoverRoom`, scan again, join what was found to what the room calls things,
  build capabilities, build tools — and the dev harness had all six inline. That
  is exactly how three app hosts came to have three divergent boot sequences, the
  fix for which was `@hearthkit/host`; repeating the mistake one layer up was not
  interesting. So `bootRuntime({ …, transports: () => [createCecTransport(bus)] })`
  is the whole integration, and `?cec=mock` in the harness runs the identical
  path so the two cannot drift.
  - The seam is deliberately **not CEC-shaped**: a transport offers discovery
    sources *before* the room is built, then is handed the merged graph and asked
    what it can now do — because the answer depends on what was found and on what
    the merge decided to call it. IR, Wake-on-LAN and Matter need that same order.
  - Whether a transport exists is a *host* question, not a runtime one: the same
    Android build has CEC or does not depending on how it was signed. A transport
    that throws is dropped with a note in the boot log, because a CEC adapter that
    is not there must never stop a television from booting — and not being there
    is the normal case.
  - It costs **~0.7 KB** on every television that has no transport at all, which
    is the honest price of the seam existing and is stated rather than rounded
    away.

- **`tools/device-report-tizen.mjs`** — the Tizen twin of `device-report.mjs`,
  so a Samsung television becomes a pasteable section of
  [the Hearth Report](docs/platform/capability-matrix.md) in one command instead
  of a person copying a table out of a Web Inspector console. The formatting
  still happens on the device, by the same `exposeDeviceReport` every host ships,
  so a Tizen report is identical in shape to an Android one.

  It states three things no other target has to: **which audio API this build
  actually has** (`webapis.audiocontrol`, `tizen.tvaudiocontrol`, or neither —
  the question a retail TV exists to answer, since no image this project has run
  on had either), **which launch flags the installed package really carries**
  (Tizen drops `config.xml`'s query string, so an app that boots perfectly and
  ignores every flag is the failure mode), and an **independent volume reading
  from `vconftool`** where the build has it — evidence that does not come from
  the code under test.
- **`tools/tizen-device.mjs`**, where the sdb discovery, the `app_launcher -w`
  inspector launch, the CDP client and the vconftool readback now live once.
  They were written for `device-acceptance-tizen.mjs`; a second copy in the
  report tool would have drifted on the first bring-up day, and the two tools
  would then have disagreed about the same television.

- **The first report from real television hardware**
  ([`docs/platform/reports/tizen-ttq55uq1cs.md`](docs/platform/reports/tizen-ttq55uq1cs.md)),
  an HKC TTQ55UQ1CS on Tizen 7.0: **16 ok · 0 error**, and
  `device-acceptance-tizen.mjs` reports PASS — the CI tool sequence and end
  state, Chinese turns included. Every claim in
  [the Hearth Report](docs/platform/capability-matrix.md) about Tizen audio was
  written from an emulator that had no audio API; one of them is now a
  measurement, and the rest are marked for what they still are.

### Changed

- **`engine-strict` is off again, one day after going on.** Its first victim was
  Dependabot: the updater runs pnpm in its own container on its own Node, the
  install failed with `ERR_PNPM_UNSUPPORTED_ENGINE`, and Dependabot read that as
  *"these dependencies are no longer updatable"* and closed its own pull
  request — while the three updates it wanted were sitting on the registry. A
  gate that stops the repository maintaining itself is not worth what it
  catches, and CI already refuses anything that fails on the version `.nvmrc`
  names. `engines.node` goes back to being a statement to humans; the refusal
  lives where it blocks a merge.
- **The supported Node floor is now 26**, and `.nvmrc`, `engines.node`, all five
  CI jobs and `@types/node` all say so. They had drifted apart: the floor said
  20, CI ran 20, and `@types/node` was bumped to 26 — so TypeScript was checking
  this code against a runtime six majors newer than the one it promised to run
  on, and would have accepted any call the supported runtime does not have.
  Types that describe a different runtime than the one you ship on are the same
  failure this project refuses everywhere else: a confident answer from
  something that cannot actually do it. Only `apps/cli` and
  `packages/adapter-linux` execute on Node — a TV bundle runs in a WebView and
  `tools/*.mjs` are development-only — so this binds contributors and CLI users
  and nothing that reaches a television.

- **Voice on Linux** (`adapter-linux`), verified on a Raspberry Pi 3B with a
  ReSpeaker 4-Mic array. Every other adapter gets voice from something that
  already exists — the browser hands web, Tizen and webOS a `SpeechRecognition`
  and a `speechSynthesis`, Android has a bridge to the platform's engines. A Pi
  has a microphone, a speaker and nothing that turns one into words, so this is
  the first place in the repo that had to say out loud where recognition comes
  from.
  - It does not guess. `arecord` captures, `espeak-ng` speaks, and **the step in
    between is injected**: a `Transcriber` is a function from audio to text, and
    a build without one answers `unsupported` rather than listening to a
    microphone it cannot understand. `createOpenAiTranscriber` is the one
    implementation shipped, because the runtime already speaks that schema for
    planning — pointing it at a whisper server on the LAN is the same move as
    `?llm=`.
  - **`startWakeWord` is deliberately not implemented.** It needs an always-on
    detector, and the honest options here are a third-party engine or a bad
    imitation of one. `VoicePipeline` makes those methods optional exactly so an
    adapter can decline, and `has("voice")` stays true for the half that works.
  - `detectVoice` asks the two halves separately, because they are two
    questions: a box with a microphone HAT and no `espeak-ng` can hear and not
    answer. It reads a capture *card* out of `arecord -l` rather than trusting
    its exit code — that command exits 0 and prints only a header when there is
    no microphone at all, which had already reported a microphone on a Pi that
    had none.
  - Stated rather than hidden: the listening window is fixed, there is no
    voice-activity detection, and `stopListening` cannot cut `arecord` off
    mid-word — what it guarantees is that nothing arrives afterwards. A caller
    that pressed stop and then received a transcript would have been right to
    call that a bug, so there is a test for it.
  - On hardware: `detectVoice` → `{capture: true, tts: true}`, `speak()` spoke,
    and a 3-second attempt handed the transcriber **384044 bytes** — exactly
    3 × 16000 × 4 channels × 2 bytes plus a 44-byte header.

- **The first real HDMI-CEC bus** (2026-09-16). A Raspberry Pi 3B on HDMI 3 of
  an HKC TTQ55UQ1CS, `v4l-utils` 1.30.1, kernel 6.18.50 — `tools/verify-cec.mjs`
  run natively on the Pi, which also means **the workspace builds and its tests
  pass on ARM64** for the first time. An adapter answered, the bus scanned,
  `0.0.0.0 · TV` came back through the discovery source as `tv, internal`, and
  the topology parser read the same device count from the raw output as the tool
  did. The transcript is now `TOPOLOGY_PI3B_REAL` in `adapter-linux`, standing
  beside the invented fixtures it judges — including the one case only real
  output has: the adapter describes *itself* as `Logical Address : 4 (Playback
  Device 1)` in the driver block, which is exactly the shape that would make a
  looser parser report the Raspberry Pi as a device in the living room.
  - The television answers `Vendor ID: 0x0000f0 (Samsung)` on a set that is
    **not Samsung-branded**, so a CEC vendor id cannot tell a licensed Tizen TV
    from a Samsung one.
  - What one television still cannot settle: `verified` for a power change needs
    a **second device** on the bus. Here `0/0` devices answer `<Give Device Power
    Status>` — the TV is the platform's own, not a CEC target.

### Fixed

- **`getMute()` does not exist on the standard Tizen audio API.** It is
  `isMute()`. `adapter-tizen` prefers Samsung's `webapis.audiocontrol` and falls
  back to `tizen.tvaudiocontrol`, and every other method it needs is spelled
  identically in both — which is exactly why this one survived: the code read
  `getMute` off whichever object it was handed, and no image this project had
  run on carried *either* API, so the line had never executed. Its first
  execution was on a television that could answer the question perfectly well,
  and it answered `TypeError: (...).getMute is not a function`. Asked by name
  now; the probe went from `15 ok · 1 unsupported` to `16 ok · 0 unsupported` on
  the same set.
  - What it had cost is the part worth keeping: with the mute read failing, goal
    mode answered *「turn it down」* with "I can't tell how loud it is right now"
    and ran nothing. The same goal now plans `tv.audio.set_volume(level=5)` and
    comes back **verified**. One unreadable value had withdrawn a working
    capability.
- **The bring-up tooling could not drive a retail television at all.** A real
  set reports `intershell_support:disabled`, and `sdb shell echo hello` returns
  empty output with exit 0 — so `app_launcher -w`, `app_launcher -k` and
  `vconftool` all "succeeded" and did nothing, and the launch step then failed
  with `no page target on the Web Inspector endpoint`, which blames the
  inspector. `tizen-device.mjs` now goes through the restricted shell's own
  vocabulary — `0 vd_applist`, `0 debug <vd-app-id>`, `0 was_kill <vd-app-id>` —
  and keeps `app_launcher` as the fallback, because the emulator is the special
  case here, not the television. Resolving the id is part of it: an installed
  app has both an `app_tizen_id` (what `config.xml` declares) and an `app_id`
  (minted at install time from the project directory), the `0` verbs take the
  second, and neither predicts the other.
- **A suspended page hung the acceptance runner forever.** Launching another app
  can stop the television scheduling ours: the CDP request is delivered, nothing
  rejects, nothing closes, and Node exits with `Detected unsettled top-level
  await` and no explanation. Every CDP call now has a 60-second limit and says
  what a timeout means; the runner stops at that step instead of spending the
  limit again on each remaining one, and snapshots the tool sequence after every
  turn so the evidence for the steps that *did* work survives. Observed once on
  a cold launch and not reproduced on the next run, so it is recorded as timing,
  not as a rule.
- **`sdb devices` was misread on the first run after a reboot**, and the tool
  said a television was attached when none was. The daemon prints
  `* Server has started successfully *` above its header on that first call, so
  skipping one line left the header itself looking like a device. The run then
  failed several steps later at `app_launcher` with `error: target not found` —
  a sentence about an app id, which sends you to check the app id. Device lines
  are now identified by rejecting banners and headers rather than by position,
  and a device listed as `offline` or `unauthorized` is called out instead of
  being used. Wrong exactly once per boot, which is exactly when someone is
  connecting a TV for the first time.
- **`pnpm test` could not finish on a many-core machine.** `pnpm -r` runs four
  packages at a time and each one's vitest starts one fork per core, so a
  16-core box ran ~60 processes over 16 cores; tinypool's shutdown window then
  expired while a worker was descheduled and the run died with
  `Error: Failed to terminate worker` *after every test in it had passed*. Four
  packages hit it at once, `pnpm -r` stopped at the first, and six packages never
  ran at all — while CI, with fewer cores to oversubscribe, stayed green and
  reported nothing. `tools/test.mjs` now divides the machine once: it picks the
  workspace concurrency and hands vitest a matching `VITEST_MAX_FORKS` (and
  `VITEST_MIN_FORKS`, without which the minimum stays at one per core and every
  package dies at startup instead). The whole suite went from unfinishable to
  **775 tests green in 100 seconds**; oversubscription had not been buying
  parallelism, it had been paying for it.

Five more defects in code that was already green, all found by CEC being the
first thing that reaches past the television — and all correct for every device that
had existed until now:

- **A parent link could point at a node that no longer existed.** The CEC source
  named a device's parent by the id *it* would have given it, and the graph then
  merged that parent into a node someone had registered by hand under a different
  id — leaving the child pointing at nothing. `inputPortFor` walks that chain to
  answer "which input shows this device", so an Apple TV behind an AVR silently
  had no port. Parents are now named by a strong key (`parentCecAddress`) and
  resolved by `DeviceGraph.linkParents()` after a discovery pass, when every node
  has settled. An unresolvable link stays pending rather than being written as a
  dangling id: the parent may be a switch that does not speak CEC, and it may
  also just be next in the list.
- **The agent told you the TV had done something another device did.** "Asked the
  TV to `ps5.power.on`" was safe to hard-code while every capability was the
  television acting on itself; the TV is the thing that *sent* the message. The
  outcome summary now names the device the steps are actually about, and says
  "I can't" rather than "This TV can't" when the step was not about the TV. A
  plan touching several devices gets a sentence with no subject rather than a
  wrong one.

- **A read-back could verify against its own assumption.** The executor's
  `read_back` branch checked that the verifying read *succeeded*, not that it
  *answered*, while the step's optimistic write was already sitting on that path.
  Every reader in this repo always answers — a TV that reports its volume at all
  reports a number — so the case had never arisen. Over CEC, a device that
  acknowledges `<Give Device Power Status>` and says nothing is ordinary, and the
  result would have been a confident `verified` for a console that never woke:
  the worst answer this system can give. It now checks the backing source,
  exactly as `state` verification already did.
- **Two devices on one HDMI port merged into one.** Device identity fell back to
  the HDMI port, and an AVR at `3.0.0.0` and the box plugged into it at
  `3.1.0.0` are both "on HDMI3" — so the room silently lost a device. The
  identity rule already named the CEC address; nothing stored it. `DeviceNode`
  now carries `cecAddress`, `match()` uses it ahead of the port, and the stored
  source carries it back through persistence so the room does not re-merge them
  on every boot.
- **Two CEC devices could not coexist.** Core names a device-power tool after its
  *provider*, so a second CEC device also wanted to be `cec_power_on`, and the
  registry throws on a duplicate name — a boot crash in any living room with a
  console and a set-top box. Tool names are per device now.

## [0.2.0] - 2026-08-28

The living-room tier: the runtime stopped being a chat loop with tools attached
and became an agent with a model of the room, a plan, a policy and a read-back.
It also acquired a name — **Hearth** — and a size budget.

### Added

- **The project is called Hearth, and its namespaces are `hearthkit`.**
  `tv-ai-agent` was a description, not a name: it could not be searched for and
  it generated no vocabulary for the ideas here. Every globally-unique namespace
  is `hearthkit` (the only candidate free on npm, GitHub and the domain at once);
  the repository is `andycywu/hearth`, because *Hearth* is the product and
  `@hearthkit/*` is where its packages live. Storage prefixes changed from
  `tv-ai-agent` to `hearth`, which breaks continuity once — history, installed
  skills and the saved device graph under the old prefix become invisible.
  Pre-release is the only moment that is free. Deliberately **not** renamed: the
  Android / Tizen / webOS application ids, because an app id is an installed
  identity and changing it invalidates every documented `adb` line.
  [ADR-0003](docs/adr/0003-name-and-namespace.md) records the availability checks
  and the runners-up. The GitHub Pages demo URL is now
  `andycywu.github.io/hearth/`; GitHub redirects a renamed repo's own URLs but
  **not** its Pages site, so the old link is dead rather than forwarded.
- **Build profiles — optional code is removed at build time, not skipped at
  runtime** (`core/src/features.ts`, `tools/bundle.mjs`). A television parses the
  whole bundle on every single launch, on a launcher's memory budget, so "ship it
  and branch around it" is not free there. `--full` / `--with` / `--without` fold
  six features out through `esbuild` `define`, taking everything they import with
  them — measured on the ModelPilot planner: 17.4 KB → 0.1 KB. Three profiles:
  **74 KB** minimal, **95 KB** default, **121 KB** `--full` (adds `?diag`, the
  offline brain, the keyboard and `?demo` — **use it for bring-up**). Installable
  packages, measured rather than estimated: `.wgt` 92.6 KB, `.ipk` 41.9 KB.
  `bundle-features.test.ts` builds the real entry and weighs it, so a regression
  is a failing test rather than a fatter download.
- **`@hearthkit/host` — one boot sequence for all four hosts**, replacing four
  copies that had drifted apart in the ways copies do. A fifth host now
  implements an adapter, not a boot.
- **Planning cost is counted** (`core/src/planner/meter.ts`). Every plan carries a
  `source` — `deterministic`, `model`, `remote`, or `local-fallback` for a remote
  engine that was asked and could not answer — and `agent.planning` counts them
  beside chat turns, which are never free. The ratio between the two decides
  whether goal mode is a product or a demo, and it had never been measured.
  First result, from `pnpm bench`: **the four P0 scenarios plan for 100% zero
  tokens**, 1.7 ms average, no model call at all. Counters are local and read by
  `pnpm bench` and the device report; they are sent nowhere.
- **`tools/device-report.mjs` — one command turns a television into a pasteable
  report.** It launches the app in goal mode, runs the capability probe with
  writes, puts the four P0 scenarios through the planner, and writes a finished
  markdown section into `docs/platform/reports/`. The formatting happens *on the
  device*, by the same code every host ships, so a report taken by hand from a
  WebView console — `(await window.__hearthReport({allowWrites: true})).markdown`
  — is byte-identical to one the tool collects. A platform with no `adb` is not a
  second-class contributor. The section that earns it is the one no adapter can
  produce about itself: **did anything accept a command and then do nothing?**
- **Install identity and service metrics** (`core/src/identity.ts`,
  [`docs/service-metrics.md`](docs/service-metrics.md)). A service business has to
  know how many devices use it; this repo had already promised the runtime does
  not phone home. Both hold, because ModelPilot is the only egress and a host
  opts into it with a credential: three headers ride along on calls that were
  already happening (`x-hearth-install`, `x-hearth-runtime`, `x-hearth-mode`) and
  the rest is derived server-side. No analytics client, no event queue, no second
  endpoint. In `off` mode no signal exists at all. The id is random, generated on
  the device, stored locally and resettable — not the Android ID, not a serial,
  not a MAC, not an advertising id; two identical televisions in the same shop
  get different ids and a test asserts it.
- **A Living Room agent runtime under the chat loop.** The agent kept no state
  between tool calls, could not describe the room it was in, and reported every
  action as a success whether or not the TV did it. Six additive modules in
  `packages/core/src` change that: a **World Model** (facts with source,
  confidence and decay), a **Capability Graph** (what can be done here, with what
  risk, verified how), a **Device Graph** (what is in the room, and on which
  port), a **Planner** with a verification loop, a **Policy engine**, and
  declarative **skills**. Docs: `docs/architecture.md` and the seven design
  documents beside it.
- **Goal mode.** `agent.pursue(goal)` and `agent.pursueSkill(id, params)` run
  plan → policy → execute → verify, beside the existing chat path and sharing its
  world, tools, policy and confirm handler. `plan:start` / `plan:step` /
  `plan:end` reach every renderer through the shared view-model. In the dev
  harness, `?plan=off` forces the chat path so the difference is visible.
- **`policy:decision` events**, so "why did the TV do that?" — and "why did it
  refuse?" — are answerable after the fact.
- **The room persists.** Device topology is stored in `platform.storage`
  (`registerDevice` / `saveDevices` / `forgetDevice`), a `platform` discovery
  source reports what the TV itself can see, and `?devices` prints the tree with
  its confidence and sources visible. Power state deliberately does not persist.
- **ModelPilot integration, first stage** (`packages/modelpilot`). Planning and
  reasoning can go to the ModelPilot execution decision engine; device control
  does not. It plugs in as a third `Planner` behind the existing seam, so the
  tool layer, the HAL and every adapter are untouched, and a returned plan is
  rebuilt through the local Capability Graph — preconditions, verification and
  fallbacks come from the television, never from the answer. Three modes
  (`off` / `shadow` / `enforce`, default `shadow`, forced `off` with no API key),
  an allowlist-based room-state minimiser, typed errors with an explicit fallback
  policy, and telemetry that structurally cannot carry a key, a prompt or a room.
  See [modelpilot-integration.md](docs/modelpilot-integration.md) and
  [ADR-0004](docs/adr/0004-modelpilot-boundary.md).
- **A perception path with no camera in it.** `PerceptionManager` gates sensors:
  nothing starts without a policy grant, every event is stripped of raw capture
  and identity fields (frames, data URLs, transcripts, face embeddings) before it
  reaches the world model or a prompt, and revoking a grant discards events even
  from a source that ignores `stop()`. `packages/perception-mock` proves it end
  to end with a scripted occupancy source and a deliberately misbehaving one.
  `?perception=mock` in the dev harness, with a visible sensor indicator.
- **An LLM planner, validated against the Capability Graph.** The model proposes
  capability ids and arguments only; preconditions, effects, verification and
  fallbacks come from the graph, and five checks reject a bad proposal before
  anything runs — with the reasons kept on `Plan.rejections`.
  `agent.pursueIntent(text)` routes: known skill, else model plan, else
  conversation. Opt-in via `llmPlanning`.
- **Titan OS and Xumo adapter stubs** (`packages/adapter-titan`,
  `packages/adapter-xumo`): the shape of the platform bridge each needs, with
  typed `unsupported` until a real one is wired up — no invented API names. Both
  pass the provider contract and join the acceptance run, which now covers six
  targets. Adding them touched no file under
  `core/src/{world,planner,capabilities,devices,policy}`, which was the point.

### Changed

- **The provider contract checks coherence, not privilege.** It required volume,
  mute and an app list to *work*, which quietly defined a conforming adapter as
  one running on a fully-privileged TV — while the Tizen emulator (no audio API at
  all) and an app-level Xumo build are smaller adapters, not broken ones. Now
  either the group round-trips or every call in it refuses with a typed
  `unsupported`. Still forbidden: a read that answers beside a write that
  silently does nothing.
- **Tools are generated from the capability catalogue.** The tool list was
  written by hand and described by the catalogue afterwards; now the capability
  owns the name, description, schema and risk, and `tv-tools.ts` keeps only the
  platform calls. `ToolSpec.confirm` is derived from `riskLevel`, so the two can
  no longer drift. The model-facing vocabulary is unchanged — `packages/acceptance`
  passes untouched.
- **Switching input is `medium` risk**, which is what its `confirm: true` always
  meant: it takes the screen away from whoever is watching.
- **The capability probe no longer identifies tools by their names.** Which
  capabilities a read speaks for is a `vouchesFor` field on the read capability.
  `CapabilityProbe.withdrawn` is capability ids now, with tool names under
  `tools` and per-id `reasons`.
- **With no confirm handler, a step needing confirmation is declined** rather
  than run. An agent with nobody to ask should not take the screen away. Hosts
  that genuinely have no user pass `unattended: true`. Every host in this repo
  already supplies a handler, so nothing shipped changes.

### Security

- **The API key could end up on the television.** The `?debug` status line
  printed the launch query verbatim, so launching with `?key=sk-…` put a live
  credential on screen — and on a shipped TV that key is the same for every unit
  of the model, so one photograph is everyone's key and everyone's bill. Nothing
  redacted it. `redactSecrets()` now masks `key`, `token`, `secret`, `password`
  and friends wherever the flags are shown, and the runtime warns once when a key
  arrives through the URL at all, because that URL also lives in shell history
  and in the launch intent. Verified on the emulator: the line now reads
  `key=***`.
  - Deliberately not masked: `keyboard`, `monkey` and anything else that merely
    contains a secret-ish word. Hiding a real flag would make the line useless
    for the thing it exists for.
- **Two ways to keep the key off the launch URL**, both optional:
  - `adb shell am start -e llmKey sk-…` provisions it once into the AOSP host's
    keystore (AES-GCM, key held by Android; no new dependency). The extra is
    removed from the intent as soon as it's read, and only its *length* is
    logged. This keeps the key out of the URL, the history, the logs, the screen
    and the APK — but not out of the app, since the page is what calls the model.
    `LlmSecrets.kt` states that boundary next to the code rather than letting it
    be assumed.
  - `examples/llm-relay` holds the key on a server you run, so it is never on the
    TV at all — the only arrangement that survives a device in someone else's
    hands. ~100 lines, streams straight through so tool calling and token-by-token
    replies keep working. Verified end to end: the emulator drove a full turn
    through it with no key on the device.
  - `docs/on-device-inference.md` now lays out all four options weakest-first,
    including what the relay's shared token does *not* buy you.

### Changed

Architecture review pass — three small changes, no restructuring:

- **Every TV tool answers in one shape.** `{ ok: true, data? }` or
  `{ ok: false, error: "unsupported" | "failed" | "offline", message }`.
  Previously "this TV can't do that" was a thrown `Error` whose message began
  with `"Not supported: "` — a convention **nothing parsed at runtime**; only the
  adapter tests asserted it. The agent flattened any tool error to
  `{ error: "<english prose>" }`, so unsupported, failed and offline were
  indistinguishable to the model, which is the difference between "stop asking"
  and "worth a retry". Adapters were **not** changed — they still throw, and the
  classification happens once at the tool boundary, so the working AOSP path was
  untouched.
  - **Adapters now throw `TvUnsupportedError`** rather than a plain `Error` whose
    message starts with `"Not supported: "`. Classifying on that prefix worked
    and was one typo from silently not working: rewording it to `"Unsupported:"`
    compiles, reviews fine, and quietly downgrades the result from *unsupported*
    to *failed* — so the viewer is told "try again" about something that never
    can. The prefix match survives as a fallback for adapters written outside
    this repo, documented as best-effort. Verified on the emulator: asking to
    switch input now answers "This TV can't do that: setInputSource (needs a
    platform signature on most builds)".
  - The offline scripted brain had to learn to pair a result with its call id to
    tell a reader's answer from a mutator's confirmation. It had been inferring
    that from the payload's shape, which only worked because mutators happened to
    carry `ok` and readers didn't.
- **`hasCapability()` in platform-api.** All four adapters had the same `has()`
  line copied in with their own `as any`; the cast now lives in one place with a
  reason next to it.
- **`detectSpeechEngines()` moved from core to platform-api.** It names Samsung's
  and Android's globals, and the agent core must not know what a Samsung is.
  platform-api is already the layer that touches platform surfaces. Left as a
  global probe rather than hidden behind `PlatformProvider.voice`, deliberately:
  the useful answer is what the firmware could support *whether or not* an
  adapter wired voice up.
- **The "one vocabulary" rule is now a test**, not a convention: no tool name may
  contain an OS, the core vocabulary must be byte-identical across web / Tizen /
  AOSP / webOS, and any tool that varies must be capability-gated. Writing it
  caught that the sets already differ — by exactly the four `media_*` tools,
  which is the intended capability gating and not an OS leak.

It no longer looks like a test build. The screen used to open on an engineering
status line, a grey disc and a line of grey hint text, and every surface had
picked its own colours:

- **One theme for all four hosts** (`applyTvTheme`), replacing four stylesheets
  that had drifted apart. The palette, the font stack and the glass treatment are
  tokens now, so the keyboard, the dialog and the avatar can't invent their own
  blue.
- **The window is translucent on AOSP** — the agent appears *over* what you were
  watching and dims it rather than replacing it. That needed the native side: a
  translucent Activity theme and a cleared WebView background, because a WebView
  paints opaque by default. The canvas also stopped filling itself with opaque
  black, which was what made an overlay impossible however translucent the window
  was. `?solid` for a bring-up capture, `?scrim=0.4` to see more of the channel.
  - **Translucency is opt-in per host, and only AOSP opts in.** It was the
    default at first, and that was wrong on two hosts out of three: Tizen and
    webOS give a web app no way to make its window see-through, so the page
    composited its scrim over the web runtime's own pale backing and the whole
    screen came out washed-out grey. Caught on the Tizen emulator, not reasoned
    about. `?translucent` forces it on where you want to try.
  - CSS cannot blur another native window — `backdrop-filter` only ever sees the
    page's own content — so dimming is the only tool there is, and the default
    scrim is heavier than it looks like it should be. At the first value tried the
    launcher behind made the greeting genuinely hard to read.
- **The avatar is the default renderer.** The plain DOM overlay is still there
  for bring-up as `?render=overlay`, which is the right way round.
- **The engineering line is behind `?debug`**, along with the raw tool call the
  avatar used to print along the bottom edge. Both earned their place during
  bring-up — the flags line is how the Tizen launch-flag fault was found — but
  neither is something a viewer should be reading.
- **A greeting instead of an empty screen**, drawn on the canvas so it disappears
  the instant there is a real reply, and a phase pill that says "Listening…" in
  words rather than only in colour and motion.
- **An on-screen Speak button**, because "press the voice button on your remote"
  was the only way in and is untrue on any remote without that key — and on the
  Android TV emulator, which has no remote at all, so the only way to start
  listening was `adb shell input keyevent 84`. OK did nothing on that screen at
  all. It now accepts OK/Enter, a pointer click and the remote's voice key, all
  four verified to open the microphone on the emulator. The hint text names a
  control that exists.
- **Confirmations ask in plain words**: "Switch the TV input to HDMI 1?" instead
  of `Allow set_input_source(source=hdmi1)?`. That was the one place the
  engineering face had real consequences — the safe answer to a question you
  don't understand is always No. Any argument the sentence doesn't name is still
  appended, because a gate that hides what it is asking about is worse than an
  ugly one.

### Fixed

- **A recognition attempt that produced no transcript left the app listening
  forever.** `VoicePipeline` had no way to say "the attempt is over": the only
  signal was a transcript, and `startListening()` resolves as soon as the request
  is handed to the platform, not when the attempt ends. So a no-match, silence or
  an error closed the microphone while the avatar kept pulsing — and the shell's
  own listening flag stayed set, which made every later press a no-op. Voice was
  dead until the app was relaunched, and since you can't get a transcript without
  speaking, this was the first thing anyone would hit. `onListeningEnd` is now
  part of the contract, wired to the AOSP bridge's `stopped` event (which was
  being received and discarded) and to `recognition.onend` in the shared Web
  Speech pipeline, so Tizen and webOS were affected identically. There's a 30 s
  backstop as well, because nothing here is worse than being stuck.
  - Confirmed on the Tizen emulator over the Web Inspector: `startListening()`
    resolves successfully and no transcript ever arrives, which is exactly the
    case the old code read as "still listening". `onListeningEnd` fires once.
- **Press again to give up.** The button was inert for the whole attempt, which is
  the wrong answer to "it isn't hearing me".

Voice on AOSP, which didn't work at all on a device despite passing every test:

- **The voice button did nothing.** The forwarding added in `5b8557e` overrode
  `Activity.onKeyDown`, which Android calls only when no view has consumed the
  key — the focused WebView consumes everything, so it never ran. Intercepting in
  `dispatchKeyEvent`, which sees the event before any view, is what actually
  works. BACK was unaffected because it arrives via `onBackPressed`.
- **The first reply was never spoken.** `TextToSpeech` takes ~3s to bind and the
  offline model answers instantly, so the greeting hit an engine that wasn't
  ready yet and was dropped on the floor. Warming up at launch narrowed that
  window but never closed it; the engine now holds one pending utterance and
  speaks it on init. A failed init releases it, so the avatar can't get stuck
  mid-sentence.

### Build, CI and dependencies

- **TypeScript 6.0.3, ESLint 10.9.1, typescript-eslint 8.68, esbuild 0.28** —
  verified rather than trusted, because two are major versions and one is the
  tool the whole size story rests on. esbuild was re-measured: **97.3 / 94.5 /
  97.2 KB, byte-identical to 0.23**. ESLint was checked to be actually linting
  rather than quietly finding nothing (`--format json` → 156 files, 0 problems),
  which is the failure mode a config-discovery change in a major produces.
  GitHub Actions bumped to current majors; `action-gh-release` only runs on a
  tag, so this release is its first exercise.
- **`tools/secrets-check.mjs`** — a credential tripwire over changed files,
  wired into CI.
- **`check:size` now bundles the targets it checks.** A webos budget was added
  while `bundle:all` still built only tizen and aosp, so the check was looking
  for a bundle nobody had built.
- **The pipewire CI leg waits for the daemon it is about to use.** It waited on
  WirePlumber and then called `pactl`, whose socket belongs to a third daemon —
  so whether the null sink existed came down to a race, which is why the fix
  looked like a fix and then like a regression. Readiness is a property of the
  thing you are about to use, not of the thing that happens to be nearby.
- **`tools/mock-modelpilot-server.mjs` exits after 15 idle minutes**
  (`--idle <seconds>`). Five abandoned instances, days old, once made the
  repository directory itself un-renameable — each holds a working-directory
  handle on the repo root. A fixture that outlives its test is not harmless.

### Documentation

- **The README says what this is and what it is not**, on the first screen:
  an experimental open runtime and a testbed, not a TV OS, a launcher or a
  content product, and affiliated with nobody. The finding that shaped it is
  stated rather than buried — on every OS whose image we do not own, the flagship
  scenario is **refused**, because input switching needs a platform signature on
  Android and a partner certificate on Tizen and webOS.
- **[The Hearth Report](docs/platform/capability-matrix.md) is promoted from an
  internal note to the project's main output.** No company can buy twenty
  televisions across five firmware generations, and no amount of further software
  produces that table — only people with different TVs in different living rooms
  can. So the highest-value contribution here needs no code: run `?diag` on a
  television nobody here owns and paste what it said.
- **CONTRIBUTING gains support tiers, a refusal list and a review promise** —
  what will not be accepted (content search, telemetry, vendor blobs, guessed
  platform APIs, anything widening the perception boundary), because a short firm
  list attracts the right people and saves an argument.
- **[`HARDWARE_VERIFICATION.md`](docs/HARDWARE_VERIFICATION.md) covers the room,
  not just the TV** — grouped by what you would have to physically obtain, since
  "needs hardware" on its own is not actionable.
- **STATUS, the roadmap and the internal handoff were rewritten against the
  code.** All three had drifted: two different wrong test counts, no mention of
  ModelPilot, `@hearthkit/host`, build profiles or the device report, and a
  handoff still describing a `tv-ai-agent` repo with 163 tests. A project whose
  entire premise is not claiming things it hasn't verified cannot ship a stale
  status page.

## [0.1.0] - 2026-08-05

First release. The `0.1.0` heading below was written in July but never tagged —
no release was ever published — so this one carries everything, and the original
notes are kept as *Foundations* rather than pretending there was a version in
between.

### Added

You can talk to it:

- **A real confirmation dialog**, replacing `window.confirm`. That placeholder
  blocks the JS thread, isn't reliably focusable with a D-pad, and is stubbed out
  on some TV builds — which silently turned the confirmation gate into "always
  approve". The replacement is a 10-foot modal driven by the same remote intents
  as the keyboard, and it becomes the default wherever there's a DOM.
- It defaults to **No**, and Back declines whatever is focused: the gate exists to
  stop side effects the viewer didn't ask for, so a stray OK shouldn't launch
  anything. There's a timeout too, because a modal nobody dismisses is worse on a
  TV — there may be no pointer.
- Two defects only a device could show, both fixed. Android routes the hardware
  BACK key to the *Activity*, not into the WebView as a key event, so pressing it
  closed the whole app instead of declining; the page now exposes
  `window.__tvBack` and `MainActivity` asks it first. And the dialog stayed on
  screen after being answered, because an inline `display:flex` beats the user
  agent's `[hidden] { display: none }`.
- Verified on the Android TV emulator both ways: approving ran `launch_app` and
  YouTube came up; declining left the agent reporting "Action declined by the
  user" with the dialog gone.

- **CJK input, with an honest split.** The keyboard now switches layouts
  (`?keyboard=phrases` opens on one directly). Japanese gets a **real kana
  keyboard** — kana are text, so a grid is enough and no IME is involved.
  Chinese gets **ready-made phrases**, because characters cannot be typed from a
  grid: that needs an IME with a dictionary, phonetic input and a candidate list,
  which is a large component to own and miserable to drive with four arrow keys.
  A phrase list is what Netflix and YouTube already do for TV search, and it
  doubles as discoverability. A test asserts this design so nobody later "fixes"
  it into a broken half-IME.
- Verified on the Android TV emulator by picking 音量調到 30 with the remote and
  pressing Send: `?diag` afterwards read `getVolume ✅ 33` — the Chinese phrase
  reached `AudioManager` (33 rather than 30 because Android quantises volume,
  which the capability matrix already documents).

- **Voice on Tizen and webOS, with no native code** — and this corrects an
  assumption. I expected Samsung voice to need Bixby and a partner agreement; the
  TV 10.0 emulator instead reports `speechSynthesis (TTS, 4 voices),
  webkitSpeechRecognition (STT)`, because the Tizen WebView is Chromium. Both
  adapters now use a shared `createWebSpeechPipeline()` — the implementation the
  web adapter already had, moved into `platform-api` rather than copied a third
  time. Tizen went from `voice ⚠` to `voice ✅ advertised`, and `?diag` reports
  zero unsupported capabilities there.
- `?diag` gained a **`voice.engines`** row listing which speech APIs a given
  firmware actually has, including the synthesis voice count — an engine with
  zero voices is silently mute and otherwise looks identical to a working one.
  Being honest about the limit: `webkitSpeechRecognition` *existing* is not it
  *working*, since Chromium ships audio to a cloud service and that emulator has
  no network. webOS is wired the same way but remains untested.
- **Voice on Android TV** — `TextToSpeech` and `SpeechRecognizer` through the
  native bridge, exposed as the HAL's existing `VoicePipeline`. Android first
  because both are public SDK: TTS needs no permission at all and recognition
  needs RECORD_AUDIO, an ordinary runtime permission the user grants from a
  dialog. No platform signature, no vendor agreement — which is not true of
  Samsung's or LG's voice stacks.
- The mic key only appears when the platform actually has a pipeline, and voice
  shares the keyboard's field, so a transcript can be corrected before it's sent
  and both input methods live in one place on screen.
- Verified on the Android TV emulator: pressing 🎤 Speak drove the permission
  dialog, and once granted logcat shows `RecognitionService#onMicrophoneOpened`
  for `callingApp: tv.aiagent.harness` with the avatar in its listening state and
  Android's own green microphone indicator lit — the OS confirming the mic is
  open rather than our code claiming it.

- **An on-screen keyboard a remote can drive** (`?keyboard`). Until now the
  device hosts had no input surface at all — they said so on screen — so a TV
  could only run whatever was baked into the launch flags. Now it can be typed
  to. Written here rather than delegating to each platform's IME, because that
  route is capability-gated per vendor and needs a focused input the WebView may
  not get; a grid of divs works identically on all four hosts with no privileges.
- The navigation is `createKeyboardModel()`, pure and tested (27 tests). The
  interesting part is ragged rows: it remembers the column you *aimed* for across
  a short row, because without that the cursor creeps left every time you pass a
  gap and the whole thing feels broken on a remote.
- Verified on the Android TV emulator by driving it with real D-pad key events:
  typed "mute" letter by letter, pressed Send, and `?diag` afterwards reported
  `getMute ✅ true`. The word went from the remote through the agent to
  `AudioManager`.

An avatar:

- **`mountAgentAvatar()` — the agent has a face.** An abstract form drawn in
  code: no artwork to license or download, sharp from 720p to 4K, and a handful
  of arcs is cheap enough for the weakest MTK/NVT GPU. Four states that read from
  across a room — still when idle, rings travelling outward when listening,
  turning inward when thinking, wobbling when speaking. `?render=avatar` on any
  host, verified on the Android TV emulator.
- The motion is `avatarFrame()`, a **pure function** of phase and time, so it is
  unit-tested without a canvas and can be reused by the WebGL renderer later.
  It self-drives when speaking rather than requiring an audio envelope, because
  Tizen and webOS both hand playback to the platform and may never expose one.
  Honours `prefers-reduced-motion`, where the phases stay distinguishable by
  colour and shape rather than movement.
- The view-model now derives a single `phase` (idle / listening / thinking /
  speaking) so no renderer has to re-derive it. Listening outranks everything,
  including mid-turn: an open microphone changes what the viewer does, and that
  is a privacy signal as much as a UI state.

The device hosts run offline:

- **`?demo` no longer needs a network on a TV.** The offline scripted brain was
  already in every bundle, but the Tizen, AOSP and webOS hosts always built an
  HTTP client against a hardcoded `http://127.0.0.1:8080/v1`, so a freshly
  installed app on a TV whose network isn't set up yet — or on an emulator image
  whose NAT is broken — could not run the demo it ships with. With no `?llm=`
  configured they now fall back to the scripted brain, and the status line says
  `llm=offline` so nobody mistakes it for a real model. `?llm=` still wins, so
  bring-up against a real endpoint is unchanged.
- Verified end-to-end on **both** emulators with no network at all: the Tizen TV
  emulator ran all eight demo commands and `?diag` afterwards read
  `getVolume ✅ 50`, the value the demo's Japanese step set — so the offline
  agent parsed 音量を50にして and changed real device state through the HAL.
  Android did the same and answered 現在音量多少? with the device's own volume.
  The Android acceptance script still PASSes against the HTTP path.

Skills as data:

- **`@hearthkit/skill-manifest`** — a skill can now be a JSON document the
  runtime interprets rather than TypeScript it loads: a schema the model chooses
  on, one HTTP request whose `{placeholders}` come from validated arguments, and
  paths that reduce the response. That keeps the app's "no remote code" property
  intact while making a skill installable onto a TV that already shipped, and
  reviewable by someone who doesn't read TypeScript. Two sources, both offline:
  `loadBundledSkills` for manifests in the app bundle and `loadInstalledSkills`
  for ones written into `platform.storage`. There is deliberately no third — the
  runtime never fetches a skill on its own.
- The trust model is the interesting part, and it's argued in
  [ADR-0002](docs/adr/0002-declarative-skill-manifests.md): the **host** owns the
  origin allowlist and a manifest cannot widen it or put a placeholder in its own
  host; no manifest-supplied headers, so a skill can't attach someone else's
  credentials; https or loopback only; only declared parameters interpolate;
  non-GET forces confirmation whatever the manifest says; the response mapping is
  paths, not expressions, so there's no evaluator to escape and no route to the
  prototype chain. Unknown fields are rejected rather than ignored, so a typo
  can't quietly disable one of those. 56 tests, most of them asserting a refusal.
- A worked example, [`open-meteo-weather.json`](packages/skill-manifest/examples/open-meteo-weather.json),
  wired into the dev harness as `?skills=manifest` — the same capability as the
  hand-written `?skills=weather` skill, for comparison. The offline brain answers
  it from a small coordinate table and says so when a city isn't in it: a
  manifest makes one request, so it can't geocode first. That limit is real and
  worth seeing rather than hiding.

Device bring-up (Phase 2 tooling):
- **webOS `.ipk` packaging** — `pnpm package:webos` (`tools/package-webos.mjs`).
  Works around two `ares-package` behaviours: it minifies with an old uglify-js
  that can't parse our ES2020 bundle (`-n`, a flag missing from `--help`), and it
  packages the whole app directory, which in a pnpm workspace meant shipping the
  linked `node_modules` tree, the TS source and the sourcemap — 290 KB became
  34 KB with excludes.
- **First run against a real local model** (Qwen2.5-1.5B-Instruct Q4 via
  `llama-server`, reached from the emulator through `adb reverse`): tool calls
  reach `AudioManager` and change device state, but the model skips the chained
  steps (read-then-write, search-then-launch). Measured and tabulated in
  `docs/on-device-inference.md` — **tool *chaining* is what sets the model floor**,
  and 1.5B is below it. `tools/device-acceptance.mjs` now prints a diagnosis
  separating "the platform is broken" from "the model is weak", which is the
  distinction that run made concrete.
- **Tizen packaging moved to `tizen-core` (`tz`)** — Tizen Studio is EOL and the
  toolchain is now the Tizen VS Code extension. `pnpm package:tizen`
  (`tools/package-tizen.mjs`) bundles, builds and signs a `.wgt` in one command,
  with `--flags` to bake `?demo` / `?diag` / `?llm=` into the start page (Tizen
  has no equivalent of Android's `-e start`). Docs updated across
  `EMULATOR_SETUP`, `POC`, `BRINGUP_CHECKLIST`, `RELEASING`,
  `platform/tizen-bringup` and the app README.
- Documented the three Tizen certificate tiers, after an earlier claim here that
  **no Samsung account was needed** turned out to be wrong: a locally generated
  `tz cert` is enough to *build* a signed `.wgt`, but a Samsung TV (including its
  emulator) rejects it at install with `Operation not allowed : :Load archive
  info fail` — that needs a **Samsung** certificate from Certificate Manager
  (free account). A Samsung *partner* certificate remains a third tier, needed
  only for the privileged capabilities the POC defers.
- **App icon** (`pnpm icon`, `tools/make-icon.mjs`): both `config.xml` (Tizen) and
  `appinfo.json` (webOS) referenced an `icon.png` that didn't exist, which breaks
  packaging on both. Drawn in code — no image dependencies — so it can be
  regenerated at any size.
- `resolveLlmEndpoint()` — one precedence rule (`?llm=`/`?model=`/`?key=` → window
  globals → default) shared by all four hosts, so a **shipped** `.wgt`/APK/`.ipk`
  can be repointed at another model by relaunching with a query string instead of
  being rebuilt. The docs already promised `?llm=` on device; now it works.
- `tools/mock-llm-server.mjs` — serves the offline scripted brain as an
  OpenAI-compatible endpoint, so an on-device run uses the exact decisions the CI
  acceptance test asserts (`adb reverse` keeps it inside the app's CSP).
- `tools/device-acceptance.mjs` — runs the `packages/acceptance` script against a
  real/emulated Android device over the Chrome DevTools Protocol and compares the
  tool sequence and end state to the CI baseline. No dependencies; no manual typing.
- `?confirm=auto|deny` bring-up override (`confirmOverrideFromUrl`), logged loudly,
  so an automated run isn't blocked on a native dialog.
- `?diag` now also prints the report to the console, so bring-up can copy it off
  the device (`adb logcat -s chromium:I`, Web Inspector, `ares-inspect`) instead of
  reading a screenshot.
- Hosts expose `window.__tvPlatform` alongside `window.__tvAgent` so a device run
  can assert real device state.
- Custom tool extension point (`AgentOptions.tools`, `defineTool`) and a built-in
  `help` tool.
- Conversation persistence via `platform.storage` (`persistKey` + `restore()`).
- Confirmation gate for high-impact tools (`ToolSpec.confirm`, `AgentOptions.confirm`);
  `set_input_source` and `launch_app` are confirm-required by default.
- Multilingual replies: system prompt answers in the user's language; the offline
  scripted brain replies bilingually (English/Traditional Chinese).
- webOS app host (`apps/webos-app`, `.ipk`); dev-harness `?diag` view + transcript.
- Optional wake-word support in `VoicePipeline` (`startWakeWord`/`stopWakeWord`),
  implemented in the web adapter; hands-free toggle in the dev harness.
- API reference (`docs/api.md`).
- Single-surface **canvas renderer** (`mountAgentCanvas`) reusing the agent event
  wiring, plus a pure `wrapLines` helper (Latin + CJK); dev-harness `?render=canvas`.
- Standalone **Lightning 3 / Blits (WebGL)** demo (`apps/blits-demo`) — same event
  wiring, GPU-rendered; excluded from the workspace/CI (its own install).
- **Cross-target acceptance test** (`packages/acceptance`): one command script runs
  identically on web / Tizen / AOSP / webOS (mocked), asserting the same tool
  sequence and end state — hardware-free Phase 2 proof.
- LLM connector **retry/backoff** for transient failures (network / 5xx / 429).
- Gradle wrapper (8.7) for `apps/aosp-app` so the Android host builds with one
  command; the debug APK now compiles against the Android SDK.
- Shared, DOM-free **agent view-model** (`createAgentViewModel`) in
  `@hearthkit/ui` — one tested reducer over the agent events, consumed by all
  three renderers (DOM overlay, 2D canvas, Blits WebGL), so a new view layer only
  implements `draw`. Blits is now a first-class renderer without adding Vite or
  Blits to `packages/*`.

- `pnpm bench` (`tools/bench.mjs`): p50/p95 per-turn latency of the agent loop
  over the acceptance script, with the offline brain — i.e. harness overhead with
  no model or network noise. README badges (CI / license / Node).
- Japanese replies and intents in the offline scripted brain (`ja`): kana-first
  language detection, verb-final app opening ("Netflix を開いて"), ミュート /
  解除, relative volume, and a `{0}`-template phrase table so the next locale is
  a data edit.
- Non-blocking CI job that builds `apps/blits-demo`, so the WebGL renderer can't
  silently rot while staying out of the workspace toolchain.
- **Skill authoring guide** (`docs/skills.md`): pure-logic vs capability-gated
  skills, why that split decides whether a vendor signature is needed, and the
  rules a portable skill follows.
- **Example skill** `packages/skills-example` — `get_weather` over the keyless
  Open-Meteo API (timeout, flat result, model-readable errors), 13 tests with a
  fake `fetch`. Opt-in in the dev harness via `?skills=weather`.
- The offline scripted brain is now capability-aware: it reads the registered
  tool list and only proposes a custom skill's tool when the host registered it,
  so `?skills=weather` works with no model at all.
- `createConfirmHandler()` and `speakReplies()` in `@hearthkit/ui`, and all
  three device hosts (Tizen / AOSP / webOS) now use them: high-impact tools are
  gated before they fire on a real TV, and replies are spoken where the platform
  advertises voice. The dev harness uses the same two helpers, so "parity with
  the harness" is now shared code rather than a copy per host.
- Test coverage raised from 54 to 105: TV tool behaviour and media capability
  gating, diagnostics write/restore and navigation-readiness paths, AOSP
  accessibility gating, webOS Luna mapping, OpenAI request/message mapping, and
  web-adapter state/`has()` semantics.

Making it usable by someone who didn't write it:
- **`npm create tv-agent-skill <name>`** (`packages/create-skill`, also
  `pnpm new:skill`) — scaffolds a skill package whose tests already pass, so the
  first run is green rather than a compile error. `--http` generates the
  fetch variant with the two things a TV skill needs and a server-side one
  doesn't: an `AbortController` timeout and tests with `fetch` mocked. Inside the
  monorepo it lands in `packages/` and links by `workspace:*`; outside it's
  standalone. 8 tests of its own.
- **`pnpm doctor`** (`tools/doctor.mjs`) — checks Node, pnpm, whether the lockfile
  still covers every workspace package, the Android SDK / TV image / AVD /
  emulator acceleration, the Gradle wrapper, the Tizen signing profile and
  emulator VMs, and the webOS CLI; prints the one command that fixes each gap.
  Every check is there because it cost someone time. Platform tooling you don't
  need reports as "not set up" rather than failing.
- **Every device host now renders something.** `mountDeviceShell()` puts the agent
  overlay plus a status line on screen for AOSP / Tizen / webOS, which previously
  created an agent and showed a blank screen — no reply, tool call or error ever
  reached the display.
- **`?ask=…` (repeatable)** runs commands at startup, so a TV with no keyboard and
  no voice wiring can still be driven — by a launch command, a demo, or bring-up.
  Verified on the emulator, including a Chinese command.
- **Hosted demo**: a GitHub Pages workflow publishes the dev harness, so the
  runtime can be tried with no install, no API key and no TV.
- **`?demo` — a self-running demo on any host.** Eight commands (absolute and
  relative volume, a read-back, an app query, the same intents in Chinese and
  Japanese, mute→unmute so the TV is left as found), each shown on screen as
  `▶ … (4/8)` while it runs; `?demo=loop` for an unattended screen. It needs no
  model — point it at `tools/mock-llm-server.mjs`. Verified end to end on the
  Android TV emulator, driving `AudioManager` through 33 → 40 → 53.

### Changed
- `mountAgentOverlay` / `mountAgentCanvas` render the shared view-model instead
  of each subscribing to the agent bus themselves; public signatures and visual
  behaviour unchanged.
- **README rewritten for people who don't already know the project**, and the
  internal working notes (`HANDOFF.md`, task specs) moved to `docs/internal/` so
  the front page isn't someone else's to-do list.
- **Dropped the TitanOS naming.** The project is independent, so the app identity
  is now `tv.aiagent.harness` (Android package + Kotlin source tree, webOS app id;
  the Tizen widget URI is `https://aiagent.tv/harness`, its `tvaiagent` package id
  unchanged), the webOS vendor is `TV AI Agent`, and `LICENSE`/`NOTICE` read
  `Copyright 2026 TV AI Agent contributors`. Docs that framed privileged signing
  as "TitanOS-owned devices" now say "devices you own" / "a platform vendor",
  which is what was actually meant. Done before publishing on purpose: an app id
  is the installed identity, so changing it later would orphan installs.

### Fixed
- **`platform.storage` never persisted anything, on any platform.** All four
  adapters backed it with an in-memory `Map` (AOSP with a Kotlin `HashMap`), so
  `Agent`'s `persistKey` — whose entire promise is that a conversation survives
  an app reload — silently lost everything on restart. Nothing errored; the data
  just wasn't there. Now: `SharedPreferences` on AOSP, `tizen.preference` (with a
  localStorage then memory fallback) on Tizen, `localStorage` on webOS and web.
  The existing test couldn't catch it because it reused one adapter instance;
  the new one builds a second adapter, which is what a restart actually is.
- **AOSP: the runtime never started on a device.** `index.html` loads `main.js` as
  an ES module, and module scripts are CORS-blocked from `file://` (null origin),
  so the WebView only ever showed the placeholder page. Assets are now served
  through `WebViewAssetLoader` on a virtual origin.
- **AOSP: no request to a local model could succeed.** Android blocks cleartext
  http from targetSdk 28, so every call to an on-device model server failed with a
  bare "Failed to fetch". Added `network_security_config.xml` permitting cleartext
  for loopback only (not app-wide). The app origin is http for the same reason:
  WebView, unlike desktop Chrome, does not exempt localhost from mixed-content
  blocking, and `MIXED_CONTENT_COMPATIBILITY_MODE` still blocks fetch/XHR.
- **AOSP: relaunching with new flags did nothing.** `am start` on a running app
  didn't redeliver the intent, so `?diag` / `?llm=` were ignored; the activity is
  now `singleTop` and reloads in `onNewIntent`. This also avoids `force-stop`,
  which makes Android drop the app from the enabled-accessibility list and thereby
  disables navigation.
- **AOSP: "not supported" reasons were lost across the bridge.** Android replaces
  anything thrown inside a `@JavascriptInterface` method with a generic "Java
  exception was raised during method invocation", so a merely-unavailable
  capability was reported as a hard **error** in bring-up. The adapter now supplies
  the reason (and points at the accessibility-service setup where relevant).
- AOSP: `list_apps` could report the same app twice — one package can expose
  several launcher activities, and the agent identifies apps by package, so the
  model saw duplicates. Deduped in the bridge.
- **AOSP: volume drifted.** The 0-100 ↔ device-steps conversion truncated in both
  directions, biasing every value down and compounding across relative
  adjustments; it now rounds.
- AOSP: the WebView had no `WebChromeClient`, so `window.confirm()` was silently
  cancelled — every confirm-required tool (switch input, launch app) looked as if
  a user had declined it without ever being asked. The host now shows a real,
  remote-focusable `AlertDialog` for JS confirm/alert.
- AOSP host crashed on launch: `AppCompatActivity` had no `Theme.AppCompat`
  theme. Added `Theme.TvAiAgent` (no action bar, black window background).
- `createAospAdapter()` threw a bare `ReferenceError: TvNativeBridge is not
  defined` instead of its own "are you running inside the AOSP host WebView?"
  message — the guard was unreachable because the global was read directly.
  It now reads the bridge off `globalThis`.
- AOSP `list_apps` / `launch_app` returned almost nothing on API 30+: added the
  `<queries>` launcher-intent declarations required by package visibility
  (instead of `QUERY_ALL_PACKAGES`).
- Refreshed `pnpm-lock.yaml`: it predated `apps/webos-app`, `apps/dev-harness`
  and `packages/acceptance`, so CI's `pnpm install --frozen-lockfile` would have
  failed.

### Security
- WebView hardening on AOSP (`MainActivity`: file-access flags, in-origin
  navigation) and a `Content-Security-Policy` `<meta>` in every app `index.html`.

### Foundations

The core as it stood on 2026-07-27, before device bring-up.

- Portable agent core ("the Harness"): agent loop, tool registry, LLM
  abstraction, rolling memory, typed event bus.
- Platform HAL (`@hearthkit/platform-api`) with adapters for Tizen, AOSP
  (WebView native bridge) and web/mock, verified by a shared contract test.
- Tool set: volume, mute, input source, list/search/launch apps, key navigation,
  media transport (auto-registered when `has("media")`).
- Streaming responses (`completeStream` + `token` events) and an offline
  scripted brain (`createScriptedClient`) with relative-volume commands.
- Browser **dev harness** (`pnpm dev`) with the UI overlay, Web Speech voice, and
  configurable LLM endpoint via `?llm=`/`?model=`.
- On-device capability **self-diagnostic** (`runDiagnostics`, `?diag`) and a
  capability matrix workflow.
- Android **AccessibilityService** navigation path (no special signing) and
  best-effort input switching via the TV Input Framework.
- Build/test tooling: esbuild bundler, bundle-size budget, ESLint flat config,
  CI (build → typecheck → lint → test → bundle → size), Apache-2.0, docs.

### Notes
- Advanced controls (system-wide input switch, standby, raw key injection) require
  a partner/platform certificate (Tizen) or system signature (Android); the
  open-source build degrades gracefully via `has()`.

[Unreleased]: https://github.com/andycywu/hearth/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/andycywu/hearth/releases/tag/v0.3.0
[0.2.0]: https://github.com/andycywu/hearth/releases/tag/v0.2.0
[0.1.0]: https://github.com/andycywu/hearth/releases/tag/v0.1.0
