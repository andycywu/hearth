## Raspberry Pi 3 Model B Rev 1.2 (wireplumber) — linux Debian GNU/Linux 13 (trixie) · 6.18.50+rpt-rpi-v8 (reported 2026-10-05)

**Device**: Raspberry Pi 3 Model B Rev 1.2 (wireplumber) · linux Debian GNU/Linux 13 (trixie) · 6.18.50+rpt-rpi-v8 · soc=broadcom

**Capability probe**: 12 ok · 3 unsupported · 0 error · 3 skipped

| Capability | Status | Detail |
|---|---|---|
| init | ✅ |  |
| system.getVolume | ✅ | 20 |
| system.setVolume | ✅ | round-trip ok (restored to 20) |
| system.getMute | ✅ | true |
| system.getInputSource | ✅ | app |
| system.setInputSource | ⏭️ | vendor-gated; not auto-exercised |
| system.powerStandby | ⏭️ | destructive; never auto-run |
| apps.listInstalledApps | ✅ | 30 apps |
| apps.findAppsByName | ✅ | 15 match(es) for "a" |
| apps.getForegroundApp | ✅ | none |
| navigation.available | ⏭️ | not ready — enable the accessibility service (navigation.requestSetup) |
| navigation.sendKey | ⛔ | Not supported: key injection — needs xdotool (X11) or ydotool (Wayland, plus uinput access) |
| network.isOnline | ✅ | true |
| network.connectionType | ✅ | wifi |
| storage.roundTrip | ✅ | ok |
| media | ⛔ |  |
| voice | ⛔ |  |
| voice.engines | ✅ | none detected |

**Withdrawn on this device** — offered by the catalogue, refused by the hardware:

- `tv.input.switch` — reported unsupported

### Goal mode

**“switch to hdmi2”** → `input_switched`

- `tv.input.switch(source=hdmi2)` — **unsupported** — switching input — this device has no TV inputs to switch between
- _This TV can't tv.input.switch(source=hdmi2): switching input — this device has no TV inputs to switch between_

**“play ps5”** → `gaming_session_active`

- nothing runnable — out of reach: devices.ps5.power, tv.input
- _I can't do that on this TV: devices.ps5.power, tv.input._

**“turn it down”** → `volume_reduced`

- `tv.audio.set_volume(level=10)` — **verified**
- _Done: tv.audio.set_volume(level=10)._

**“movie night”** → `movie_night_active`

- nothing runnable — out of reach: content.state
- _I can't do that on this TV: content.state._

### Did anything accept a command and then do nothing?

Nothing detected in this run. (Only actions with a read-back can answer this;
anything reported `unverified` above is a case where the device cannot say.)

### Planning cost

4 plan(s), **100% needed no model** — deterministic 4, model 0, remote 0, fallback 0, chat turns 0.

### The room

```
Living Room
  Raspberry Pi 3 Model B Rev 1.2 (wireplumber) [tv] — built in · 100% · platform
  PlayStation 5 [ps5] — HDMI2 · 100% · manual
  Set-top box [stb] — HDMI3 · 100% · manual
```

### Notes

- hearth 0.3.0 CLI on Node v26.8.2; room seeded as `demo`
- probe ran with writes: one volume round-trip was performed
- gated steps were approved automatically (`--yes`)
- transport: cec: bus present, no reachable devices
- **Taken with v0.3.0+26ccba2 and read against the box afterwards.** Two rows above
  are wrong about the box, not about the run, and both were fixed the same day:
  `voice ⛔ / voice.engines: none detected` — the box has `arecord` and `espeak-ng`;
  the CLI only wired voice with `--voice`, and core's engine detection looks for
  browser APIs. `navigation.available: enable the accessibility service` — that
  is an Android setting; on a Pi the honest answer is "not available".
- **The television is a Titan OS set on a MediaTek MT9620** — not the HKC
  Tizen set the 2026-09-16 CEC run used. `cec-ctl` sees the Pi at `3.0.0.0`
  (HDMI 3) and the TV at `0.0.0.0`, CEC 1.4, `Vendor ID: 0x00903e (Philips)`,
  OSD name `TV`, menu language `eng`, power `On`. Philips is what a TPV-built
  Titan OS set should answer. This is the first time this project has touched
  a Titan OS television at all — from the outside, over the bus, with no app
  installed on it. The TV answered `<Give Device Power Status>` for itself
  (`On`); whether it would answer for a *standby* change is the M2 question.
- Node 26.8.2 lives in `~/.local/node/bin`, on PATH only through `.profile`; a
  non-interactive ssh — and a systemd unit — starts without it.

- **2026-11-10 — first test session after the backlog, read-only, from this PC over ssh.**
  Pi on clean power (`get_throttled 0x0` before and after), brought to `93d98fd`
  and built; the television on (CEC `pwr-state: on`) and answering ping at its
  LAN address. `hearth report` read-only: 12 ok · 1 unsupported · 0 error, CEC
  sees `tv` and the Pi as `Device on HDMI4`. Two things stopped the spoken
  replay before it started, neither of them in Hearth. **The ReSpeaker's codec
  has been dead since this boot**: `ac10x-codec 1-003b: failed to read register
  0…` at 72 s after boot and `ac10x_write error` / `bcm2835-i2s … no PCM clock`
  on every capture attempt; `arecord` returns no audio from `plughw:1,0` at the
  native 4-channel format (I/O error) or from `default` (hangs until killed),
  and PipeWire listed no source at first. The probe above still says
  `voice ✅ advertised — arecord (capture)`, because it looks for the card, not
  for a frame of audio — a capability that passes the probe and cannot capture
  is the exact shape of defect this project exists to catch, and it is now in
  the backlog (HEA-P0-01: the probe records one frame or says `unsupported`).
  Likely the HAT's I²C link or power; needs reseating and a reboot at the set.
  **The development set's debugging port is closed** on every address the
  private notes record, so `--tv-module` cannot connect (`TimeoutError` from the
  module's `/json/list` fetch, 5 s) and the replay exits before its first clip.
  It was open on 2026-11-04; what opens it is a question for the set, not the
  Pi. Nothing was sent to the television. V1 (quiet-room rms) could not be
  measured for the same reason as the replay: no audio.
- **2026-11-10, after the owner reseated the HAT and rebooted.** The codec came
  up (`ac10x codec count: 1`, `ac108_set_sysclk 24000000`) and `arecord` from
  `default` returns audio. The first capture after boot logged
  `BUG: scheduling while atomic: arecord` in the ReSpeaker driver, and the data
  still came back. **V1, measured for the first time:** the "quiet" room reads
  rms 0.26–0.31 (peak 0.94, no clipping) on all four channels alike, lag-1
  autocorrelation 0.44 — broadband noise, not speech or hum — with the ADC PGA
  at 0 dB and the channel digital volume at 222/255 (+47 dB). Whether that is
  the room (the set was on) or the HAT's floor at that gain is not settled; a
  silence gate at 0.01 cannot fire against it, so until it is, every capture
  goes to the recogniser. Two synthetic clips were then played into Hearth as
  its microphone, no television module (its port is still closed): wake caught
  both (`kws`, 1.7–2.0 s in); 「小聲一點」 was heard as 「小声鼎鼎」 and **changed
  nothing** — the spoken-text gate held, the box's volume stayed 0.90 and the
  turn went to ModelPilot as conversation (9.5 s, speech at 20.6 s); "turn it
  down" was heard as `TURN IT DOWN`, matched the local skill, and took the box
  from 0.90 to 0.80 with speech 0.9 s into the turn. That is the pipeline
  working end to end on this build with a file for a mouth; the air, and the
  television, are still to come.
- **2026-11-10, the ten synthetic clips against the set, over the network module at its new address.** The television
  had moved to another DHCP address; the "closed" debugging port was the wrong host. English **3/3 verified**: "what's
  the volume" answered 23 from a reading, "turn it down" took the set 23 → 13 by read-back, "switch to HDMI 3" was cut off
  by the run's own 580 s limit. Chinese **0/7**: the on-box recogniser heard 小亮 · 小声鼎鼎 · 小大鼎鼎 · 小音量 · 叫静茉 ·
  小ALLY姐 · 小面梭AS for seven ordinary commands, and the spoken-text gate held every time — nothing changed on the set
  (the one `VERIFIED` mute was the owner's own mute, already on before the clip). The wake word was caught 10/10. Every
  Chinese reply was spoken as "Chinese letter …" in English (fixed the same day: the voice follows the sentence). And the
  supply was bad again: `get_throttled 0x50000` before and after, on the reseated HAT — the timings in this run are not
  to be trusted and the cable or the supply is still the first thing to fix.
- **2026-11-10, afternoon, read-only, the set muted by the owner.** Pi at
  `b68c9be`. The voice probe now records a frame instead of reading the card
  list: `hearth report` on this box answers `voice.engines ✅ arecord (capture:
  1 s frame captured from "default" (32044 bytes)), espeak-ng (TTS)` — 44 header
  bytes plus one second of 16 kHz mono, exactly — and `/tmp/hearth-probe.wav`
  is left behind to check. 12 ok · 1 unsupported · 0 error, CEC still sees the
  set. `hearth setup --no-save` reports the env file at mode 600 (the new refusal
  does not trigger), still names the leftover `TV_AGENT_API_KEY`, and the wake
  word row is unchanged. **`get_throttled` read `0x50000` before and after** —
  the under-voltage of the morning persists through the reboot, so the power
  supply or cable is still the first thing to change before any timing is
  trusted. Nothing was sent to the television and nothing was spoken.
- **2026-11-10, late afternoon, the owner at the Pi, the set's sound on headphones.** The first sentences from a
  person. ModelPilot's two speech endpoints came up during the day (WAV speech; `verbose_json` transcription with a
  confidence) and the Pi was switched to them. Three live runs and one recording, in order: (1) nothing heard in 150 s
  — the ring at 5 % read as off and the owner was waiting for it; default now 20 %. (2) After a typed command the ring
  stayed magenta: a typed turn never handed it back to listening; fixed. (3) The owner's 6 s recording, "hearth, turn
  it down" at about 1 m: speech rms 0.005–0.010 over a floor of 0.001 at the HAT's boot-time PGA 0 dB; ModelPilot
  heard **"Heart, turn it down."** (confidence 0.50; 0.52 when the file was amplified ×8); the keyword spotter never
  fired on it at thresholds down to 0.05 — `HEARTH` is `HH AA1 R TH` in its lexicon — and fired at 3.3 s once
  `heart` was a keyword, after which the agent set the set's volume 13 → 3 and read it back `verified`, spoken by
  ModelPilot. (4) Live, PGA raised to 20 dB: two wakes at 39.7 s and 58.7 s, then a blue ring breathing for good —
  the quiet floor (0.113 at 20 dB) sat above the voice detector's fixed 0.01, so the utterance never ended and
  `stt_empty` was a silent event. Floors measured: 0.004 / 0.018 / 0.041 / 0.113 at PGA 0 / 6 / 12 / 20 dB. (5) Live
  at PGA 12 dB with the bar at 0.06: wake at 89.0 s, ModelPilot heard "hearth it turn off" (the owner said "turn it
  up"), the model proposed `cec_power_off_tv`, and the spoken-text gate refused it and asked again — the right
  outcome for a mishearing, 10.5 s to the first spoken word, 19.6 s for the turn. `get_throttled` was `0x50000`
  throughout. Settings now on the Pi: wake `hearth,heart,小爐小爐`, `--asr modelpilot --tts modelpilot`, ring 20 %,
  PGA 12 dB and VAD 0.06 (both remembered by `hearth setup`, applied at every start), `--tts-speed 140` for the
  owner. Two scripts in the Pi's `~/.local/bin`: `hearth-live`, `hat-check`. Still open: the Chinese sentence (not in
  the recording), the spoken-text bar against real confidences, the power supply.
- **2026-11-12 — the ten synthetic clips through ModelPilot's recogniser, three runs, nobody in the room, the Pi's own
  audio output muted so nothing sounded.** The set had moved to another LAN address again (DHCP); the old one
  refused the connection. Run 1, at `1ae4f57`: Chinese is heard for the first time — and **4/10** pass, because six
  sentences were heard and then refused (nothing vouched for the words; the service's confidence was 0.59–0.85 for
  right and wrong transcripts alike) or declined (an input switch asks first and nobody can say yes by voice). Run 2,
  at `35d8726` with five new skills and `--yes`: **7/10 not failed, 6 verified** — and one harm: for
  "音量調到二十" the service returned the prompt's own words, `小爐 音量 靜音 Netflix`, which now matched the mute skill
  and muted the set (the replay put it back). Run 3, at `62aff9b` (a recited prompt is nothing heard; no command
  words in the prompt), the four clips that had failed or flaked: **4/4 verified** — `笑聲一點` → volume 3 → 0,
  `音量掉到20` → 3 → 20, `切刀 HDMI 3` and `Switch to HDMI 3` → hdmi4 → hdmi3, each read back from the set and put
  back. Across the day every one of the ten has been acted on correctly at least once; nine are `verified` by
  read-back and the tenth, the picture layout, is `unverified` because this set's layout cannot be read. One
  unexplained result stands: in run 2 "切到 HDMI 3" answered `Done` and the replay read HDMI 4 a moment later; it did
  not recur in run 3. `get_throttled` was `0x0` at boot and `0x50000` by the end of run 1 and in every run after: the
  supply holds at idle and sags under load.
- **2026-11-12, afternoon, nobody in the room, the Pi's sink muted.** Spoken confirmation, at `811dc55`. The
  `en-hdmi3` clip followed two seconds later by an espeak-ng "yes", played in as the microphone
  (`HEARTH_AUDIO_DEVICE=file:`): wake at 1.7 s, `Switch to HDMI 3` heard (2.4 s of audio, 6.0 s to recognise), the
  reply was the question "Switch to HDMI 3? Say yes or no.", the recogniser was re-armed, `Yes` was heard (5.0 s to
  recognise) and the answer was `Done: tv.input.switch(source=hdmi3)` — the set's read-back; the turn took 7.6 s.
  The `zh-hdmi3` clip, heard as `小爐切刀 HDMI 3`: asked 「要切換到 HDMI 3 嗎？請說「好」或「不要」。」, a Mandarin
  "不要" heard as `不要`, answered 「好，沒有變更。」, input unchanged. The set was put back on HDMI 4 by a typed
  command after each run. Every spoken reply in these runs was espeak-ng: ModelPilot's speech route answered
  `400 Only speed=1 is supported` to the configured pace (it accepted one on 2026-11-10). Two things seen and not
  explained: five seconds of digital silence before the English clip cut the utterance after the wake word to
  800 ms, twice; and a typed one-shot command with the voice on in the config did not exit. `get_throttled` was
  `0x50000` before and after every run.
- **2026-11-13, afternoon, nobody in the room, the Pi's sink muted.** Three things from the day before, re-run.
  (1) The speech route, asked for one sentence at five paces with the Pi's own key: English with no pace or
  `speed: 1` came back as a 24 kHz WAV (3.0–4.4 s of audio, 4.4–9.1 s to answer, one `503` in four); `speed` 0.6,
  0.8 and 1.25 were each `403 audio_provider_not_allowed`; two Chinese sentences were that 403 at every pace,
  including none. So English replies are in the service's voice at its own speed and Chinese replies are
  espeak-ng, until the key is allowed the provider those requests route to. (2) At `835d9b1`,
  `hearth "switch to HDMI 4"` typed as a one-shot with the voice on in the config: `Done`, spoken by the service,
  `pipeline_stopped`, exit 0 after 30 s with nothing left running — it had been killed by hand after six minutes
  the day before. (3) At `3bbb079`, the file that lost its command — five seconds of digital silence, the
  `en-hdmi3` clip, a "yes" two seconds later: wake at 6.5 s as before, then `only the wake word so far — still
  listening for the command` in place of an 800 ms upload, `Switch to HDMI 3` heard whole (2.1 s of audio, 6.1 s
  to recognise), the question, `Yes`, and `Done: tv.input.switch(source=hdmi3)` from the set's read-back. The set
  was put back on HDMI 4 afterwards. `get_throttled` was `0x50000` throughout.
- **2026-11-13, later, the owner at the Pi (`hearth-live`, at `7183d41`).** One sentence, in Chinese. Wake at
  120.5 s; heard as `hearth 小爐生日快樂` (1.4 s of audio, **12.8 s** to recognise); answered in Chinese through the
  router in 7.1 s; spoken by espeak-ng, because the speech route refuses Chinese with this key (`403
  audio_provider_not_allowed`) — the owner asked why it was a robot's voice. Then the capture died: `arecord
  stopped capturing from "default": overrun!!! (at least 6744.156 ms long)`, `xrun: prepare error: Input/output
  error`. Nothing had read the microphone during the 12.8 s wait. `get_throttled` `0x50000` at start.
- **2026-11-13, the owner's second session (`hearth-live`, still at `7183d41`).** Three sentences in English.
  "hearth, volume up" at 42.0 s: heard as `hearth volume up` (2.0 s of audio, 4.2 s to recognise); not a skill, so
  the model was asked, proposed `set_volume(level=32)`, and the spoken-text gate refused it; the reply was spoken
  by the service 17.8 s into a 29.3 s turn. The same sentence at 61.9 s: heard the same, refused the same, 27.6 s.
  "hearth, set volume to 35" at 91.8 s: heard exactly (3.0 s, 6.4 s to recognise), `Done:
  tv.audio.set_volume(level=35)` from the read-back, 12.2 s — and then `arecord ... overrun!!! (at least 444.961 ms
  long)`, `xrun: prepare error`, and the box was deaf again. The speech route's refusal of a pace now reads
  `no_allowed_audio_capability — No allowed speech target supports this language and speed`; English without a
  pace was spoken by the service. Afterwards, at `b008c5b` (the capture drained continuously), a minute on the
  real microphone with nobody speaking: listening, no capture error, a clean stop.
- **2026-11-13, the owner's third session (`hearth-live`, at `63dbb40`).** Five turns, no capture error — the
  first session to get past three. `hearth volume up` (1.9 s of audio, 5.6 s to recognise): `Done:
  tv.audio.set_volume(level=45)`, 15.2 s. `hearth volume down` (5.9 s): `Done: ...(level=35)`, 13.7 s. `hearth
  switch to HDMI 3` (4.0 s): the question, 7.1 s, the recogniser re-armed. The owner's "yes" (1.4 s of audio,
  6.2 s to recognise) came back **`есть`**; the question was dropped, the model replied in Russian, 12.7 s. "hearth
  yes" at 85.0 s, heard as `hearth yes`: no question waiting, answered in Russian again. The input was not
  switched. English replies were in the service's voice; the Russian ones were not checked. `get_throttled`
  `0x50000` at start.
- **2026-11-19, nobody in the room, the Pi's sink muted (at `a36c186`).** The first runs with a session, the
  household's languages (`zh,en`, now in the Pi's config) and the turn log. The set had moved to another address
  again. English clip and a synthetic "yes": `Switch to HDMI 3` heard, `= tv.input.switch(source=hdmi3) — denied
  (Declined.)` in the terminal and "Switch to HDMI 3? Say yes or no." as the reply, spoken by the service; `Yes`;
  `= … — verified · wanted tv.input = hdmi3 · read hdmi3` and the reply **"Switched to HDMI 3."** Chinese clip
  (heard as `小爐切刀 HDMI 3`) and a Mandarin 好: asked in Chinese, `好` heard, `verified`, **「已切換到 HDMI 3。」**
  — both Chinese replies by espeak-ng, the speech route still answering `422 no_allowed_audio_capability` for
  Chinese with this key. `hearth turns` afterwards, over the eight turns of the two runs (four spoken, four
  typed): end of speech → transcript median **5310 ms**, p95 10949; transcript → reply text median 248, p95 951;
  start of turn → first sound median 195. The time a person waits is the recogniser's, by a factor of twenty over
  everything the box does. `get_throttled` was `0x0` at boot, for the first time since 2026-11-10, and `0x50000`
  after each run: the supply holds idle and not under load. Not a person's voice in any of it.
- **2026-12-01, nobody in the room, the Pi's sink muted (at `58df769` plus the three fixes below).** The set had
  moved address again. `hearth modelpilot check` against the hosted service: 10 verified, 1 unverified (streamed
  chat: 118 chunks, the first with the end), 1 failed (Chinese speech, `422 no_allowed_audio_capability`); English
  speech 1.7 s of 24 kHz WAV, and that audio recognised as "The volume is now 20." for "…twenty", confidence 0.71.
  Typed questions, each one read of the set and no model: "The volume is 17.", 「現在音量是 17。」, "It isn't
  muted.", "It's on HDMI 4.", 「現在是 HDMI 4。」. With `wakeDetector` taken out of a copy of the config the start
  line was still `wake word kws:hearth+heart+小爐小爐`. The Chinese volume clip was heard as `小爐現在音量多少?`
  and went to the model (stopped after 11 s) until the wake-word residue was taken off; then 「現在音量是 27。」,
  transcript → reply 83 ms, first sound 227 ms. The Chinese "volume 20" clip (heard `小爐 音量掉到20`) with a
  SIGINT sent as it was heard: `= tv.audio.set_volume(level=20) — verified · read 20`, `hearth: stopping — …`,
  the reply was already being spoken and was finished, exit 0 after 5.6 s. The record of that turn:
  `world.changed {"tv.volume": {"to": 20}}`, `model {"local": 1}`; `listen` was missing from every spoken turn
  until it was timed on the wall clock, then `listen: 520` on a mute clip (heard `叫盧靜音`, 「已靜音。」).
  "Turn off the tv" with `--yes`: `tv.power.off — failed (read back devices.tv.power = on …)` while `cec-ctl`
  six seconds later said `standby`; with the CEC settle wait, `verified · read standby`, and "turn on the tv"
  `verified · read on`, the set back on HDMI 4. Recognition for the four spoken turns: 4.7 to 7.3 s. The volume
  read 17 early in the session and 27 later with no command from this box in between; not explained. The two
  English synthetic clips were not caught by the keyword spotter, fed to it directly as well; the Chinese ones
  were. Volume and mute were put back. `get_throttled`: `0x0` at boot, `0x50005` after the first run under load,
  `0x50000` from then on. Not a person's voice in any of it.
- **2026-12-01, later the same day (at the commit that cuts speech on a stop).** The "volume 20" clip again, a
  SIGINT 0.2 s after it was heard, log lines timestamped. Before: speech cut, turn over 14 ms after the signal,
  exit 5.3 s later when ModelPilot's shadow plan came back. After: `= tv.audio.set_volume(level=20) — verified ·
  read 20` at +0.19 s from the transcript, signal at +0.33 s, `turn took 315 ms`, exit **264 ms** after the
  signal. Sink muted; nobody heard the cut. `get_throttled` `0x50000`. Volume put back to 27.

**2026-12-01, later — the first application opened and read back.** With the set's own module supplying its
applications, "open youtube" typed on the Pi from the HDMI input: the first run was `unverified` although the owner
saw YouTube on the screen — the read-back came before the set named it as in front (accepted in 19 ms, in front
450 ms later). With a wait for the application to arrive: `tv.app.launch(appId=YouTube) — verified · wanted
tv.foregroundApp = YouTube · read YouTube`, in English and in Chinese, each time starting from HDMI 4 (itself
`verified`). YouTube only; typed, not spoken; the Pi reported past under-voltage (`0x50000`), so no timing from
the Pi is quoted. How the set is asked is withheld.

**2026-12-02 — four applications opened and read back; sentences that must do nothing did nothing.** Typed on the
Pi, with the set's own module: YouTube, Prime Video, Netflix and Disney+ each `verified` against the application
the set reports in front (YouTube and Prime Video also seen on the screen by the owner; Netflix and Disney+ rest on
the set's own answer alone), in English and in Chinese (「打開迪士尼」, 「打開網飛」). Two applications the set's keys
know were launched once and are not offered here: one brought up an offline page nobody saw, the other a "not
available in this market" page. Seven sentences naming something the set does not have ("open video", 「打開影片」,
"open flix" …) were each answered "I couldn't find an app called …" and the set's state read the same before and
after; "open tv" and 「打開 TV」 read the set's power over CEC and answered that it was already on. Twice during
this work a test sentence of ours opened an application nobody had asked for — once through a model picking the
nearest name, once through a table that matched part of a name; both routes are closed (CHANGELOG, 2026-12-02).
Typed, not spoken; past under-voltage on the Pi (`0x50000`), so no timing is quoted. How the set is asked is
withheld.

**2026-12-02, later — a port with nothing plugged in is said to be so.** Typed on the Pi: "switch to HDMI 1" and
「切換到 HDMI 2」 were each `verified` and each reply added that nothing is sending a picture there; "switch to
HDMI 4" (the Pi's own port) was `verified` and added nothing. Before that worked, the set showed that a dead port
answers "signal present" for the first 250–500 ms after a switch, the opposite of what had been assumed, and that
the read was not reaching the CLI at all (CHANGELOG, same day). A source that is plugged in and asleep was not
tried. How the set is asked is withheld.

**2026-12-02, evening — 「電視不能看了」.** Typed on the Pi with `--watch-source hdmi4`, the Pi's own port standing in
for a set-top box. From YouTube: switched back, `verified`, 「電視剛才在應用程式的畫面，已經切回 HDMI 4。」 — and the
set read as muted there and was unmuted, which is not explained. From a dead HDMI 1: 「電視剛才在 HDMI 1，已經切回
HDMI 4。現在有畫面了。」 Muted by hand, then 「電視沒有聲音」: unmuted, `verified`. With nothing wrong: what was read
(on, HDMI 4, not muted, volume 27, a picture coming in) and nothing sent. With `--watch-source hdmi1`, a port with
nothing on it: put there, and told that the box may be off. No set-top box, no spoken sentence; the volume was
left at 27.

**2026-12-02, afternoon — a real phone, and why nothing spoken woke the box.** The owner paired a phone with the
family page on the home network: the first number was gone from the picture before it could be typed and was read
from the log; after the change that holds it up, a second pairing went through from the picture. In forty minutes
of listening (kws, `hearth` / `heart` / 「小爐小爐」) the box was never woken. The detector is not the reason: fed a
synthesized 「小爐小爐」 and "hearth" directly, it fires on both. The capture is. With the set muted and the fan off,
thirteen separate opens of the microphone at the same settings (PGA 12 dB) read a "quiet" floor of rms 0.005,
0.020, 0.020, 0.117, 0.231, 0.287, 0.289, 0.289, 0.290, 0.292, 0.349, 0.392 and 0.563 — the loud ones white
(half the energy above 4 kHz, all four channels alike, no clipping), the same signature as 2026-11-10 — with two
`xrun: prepare error: Input/output error` and a kernel trace in the voice-card driver at every start and stop
(47 "scheduling while atomic" since boot, 6 h). Earlier the same afternoon, with the set on, an open read 0.06,
mostly below 200 Hz and not on mains harmonics; the detector did not fire on words played into it then either.
A person at 1 m was measured on 2026-11-10 at what is 0.02–0.04 at this gain. So what the box hears depends on
which state the codec came up in, and in most of them a voice is under the noise. `hat-check` passes throughout:
it asks that no channel be flat, and noise is not flat. Not settled: which state is the right one, and whether the
cause is the driver on this kernel (6.18.50), the HAT, or the supply (`0x50000` all day). Also learned: this Pi's
sound goes out over HDMI, so Hearth speaks through the set's speakers and is silent when the set is muted — the
played test words in the last runs were not audible, and those runs say nothing about pickup, only about the floor.
A Piper voice (zh_CN, medium) run through the sherpa-onnx already on the box took 1.75–2.1 s per second of speech
with the model loaded and Hearth listening beside it; not a number to quote, and too slow here to be a fallback.

**2026-12-02, late afternoon — the capture is opened until it is quiet.** Twenty and then twelve more opens in a
row, 1.7 s each, read floors of 0.004–0.55; five of the 32 were under 0.04, and a 3 s pause between opens did no
better than 0.3 s. With the listener closing and reopening a capture whose quietest 100 ms is over 0.04 (24 tries
of 0.8 s): six starts settled on open 3, 4, 4, 5, 7 and 7 at floors of 0.005–0.038, four to nine seconds after
"listening". With five tries, before that, two starts of four gave up. Whether a spoken wake word is now heard
has not been tried by a person.
