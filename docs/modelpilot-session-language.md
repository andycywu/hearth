# Sessions and language: what Hearth sends, and what it asks of ModelPilot

_Written 2026-11-13, after a one-second "yes" was recognised as a Russian word
and the reply came back in Russian. For whoever changes ModelPilot's speech
routes. Hearth's half is built and described here as it is; ModelPilot's half is
a request, marked as such, with what was measured against the live service on
the day._

## What went wrong

Three parts of a spoken turn each decided the language, each alone and each
from scratch:

| Part | Decided from | What it did on 2026-11-13 |
|---|---|---|
| Recognition (`/v1/audio/transcriptions`) | the audio of one clip | wrote the owner's "yes" (1.4 s) as `есть` |
| Conversation (the router) | the words of one message | answered the Russian word in Russian |
| Speech (`/v1/audio/speech`) | the text of one reply | routed Chinese to a provider this box's key may not use |

None of them was wrong about what it was shown. Nothing had told any of them
what conversation they were in.

## The decision

**The box holds the session. ModelPilot is told, on every request, and keeps no
session state.** The box knows things the service cannot: which wake word was
said (`小爐小爐` or `hearth`, before any recognition), which languages this
household speaks, whether a question is waiting for a yes or a no, and when the
room went quiet. A second copy of that state in the service would be a second
thing to expire at a different moment.

A session begins when someone addresses the box, lasts while they keep talking,
and ends after 60 seconds of quiet. A new session is a new conversation: the
box clears the model's history, so nothing — a topic, a language, a mishearing
— carries from one person's exchange into the next.

Its language is decided once and held (`apps/cli/src/session.ts`):

1. The household's languages (`--languages zh,en`) are the outer wall.
2. The wake word is the first evidence.
3. A whole sentence confirms or changes it; people here mix languages, and the
   session follows a real sentence in the other one.
4. A short answer — "yes", "好" — never changes it.
5. A transcript in a script none of the household's languages uses is treated
   as a mishearing. It is not sent to the model; the box says it did not catch
   that, in the session's language.

## What Hearth sends today

Three fields, the same names on both speech routes. Both routes were measured
to accept them and ignore them (2026-11-13: `200` with and without).

| Field | Type | Meaning |
|---|---|---|
| `session_id` | string, `hs-<time>-<random>-<n>` | One conversation. Opaque and random; nothing about the household is in it. The same id on every recognition and speech request of a session. |
| `languages` | list of BCP-47 codes, most-used first | The household's languages. Recognition gets it as one comma-separated form field (`zh,en`); speech gets a JSON array. Absent when the box has none configured. |
| `language` | one BCP-47 code | **Recognition:** sent only while a question is waiting, and is the language the question was asked in — the clip is expected to be a one-word answer. Otherwise absent, and the service detects. **Speech:** always sent; the language the sentence is written in. |

Conversation requests carry no new field. The box adds one system message per
request naming the session's language and saying that a message in any other
language is most likely a recognition error. That needs nothing from the router.

## What Hearth asks of ModelPilot

### Recognition

1. **Choose within `languages`.** When the field is present, the detected
   language is the most probable *of those listed*, not of every language the
   model knows. For a Whisper-family model that is a comparison of the
   language-token probabilities restricted to the list; it needs no second
   pass. This is the change that would have turned `есть` into `Yes`.
2. **Honour `language` when it is sent.** It already appears to
   (`language=en` → `200`, same transcript); it is listed so it stays true.
3. **Say how sure the language was.** `verbose_json` already returns
   `language`. Add `language_probability` (0..1) beside it. The box uses it to
   decide whether a sentence is evidence enough to change a session's language;
   without it the box falls back on the script the words are written in, which
   cannot tell English from Spanish.

### Speech

4. **Route by the `language` that was sent**, not by inspecting `input`. A
   reply is labelled by the box sentence by sentence.
5. **When no allowed target supports the language *and* the pace, drop the
   pace.** Today that request is refused (`422 no_allowed_audio_capability`),
   the box asks again without `speed`, and — for Chinese — is refused again. A
   natural voice at its own speed is nearer to what the household asked for
   than no voice; the box would rather be told the pace was not applied. A
   response header (`x-modelpilot-speed-applied: 1`) is enough.
6. **Chinese, with this box's key.** Measured the same day, with and without
   `language: "zh"` and with no `speed`: `422 no_allowed_audio_capability`.
   English is spoken. Until a Chinese-capable target is allowed for the key,
   every Chinese reply is espeak-ng.

### Correlation

7. **`session_id` in the service's own records**, so the recognition, the
   conversation and the speech of one exchange can be read together, and cost
   can be counted per conversation. Nothing is asked to be stored per session,
   and no request should behave differently because of an id it has seen
   before.

## What does not change

- The box never names a recognition or speech model, voice or provider. It
  sends `model: "auto"`, `voice: "default"`; routing is ModelPilot's.
- A field the service does not know is ignored, not refused. The box relies on
  that to send these before the service reads them.
- A confidence the service did not send is never invented by the box, and the
  same goes for `language_probability`.

## How either side can check

From a box with a key (the script prints no credential):
`node tools/session-probe.mjs <clip.wav>` asks each route with and without the
fields and prints the status and the first of the body. The owner's "yes" clip
is the acceptance test for item 1: with `languages=zh,en` it must come back in
Latin or Han script.
