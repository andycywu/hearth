// Does the speech service tolerate the session fields Hearth proposes to send? Prints no credential.
import { readFile } from "node:fs/promises";
const key = process.env.MODELPILOT_OFFICIAL_API_KEY;
const base = (process.env.MODELPILOT_OFFICIAL_BASE_URL ?? "https://modelpilot.andycywu.cc").replace(/\/$/, "") + "/v1";
const wav = await readFile(process.argv[2]);
const session = { session_id: "probe-0001", languages: ["zh", "en"] };

async function transcribe(label, extra) {
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "capture.wav");
  form.append("model", "auto");
  form.append("response_format", "verbose_json");
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  const t = Date.now();
  try {
    const res = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(30_000) });
    const body = await res.text();
    console.log(`transcribe ${label}: ${res.status} in ${Date.now() - t} ms  ${body.slice(0, 220).replace(/\s+/g, " ")}`);
  } catch (e) { console.log(`transcribe ${label}: ${e.message}`); }
}
async function speak(label, text, extra) {
  const t = Date.now();
  try {
    const res = await fetch(`${base}/audio/speech`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "auto", input: text, voice: "default", response_format: "wav", ...extra }), signal: AbortSignal.timeout(30_000),
    });
    const buf = new Uint8Array(await res.arrayBuffer());
    console.log(`speak ${label}: ${res.status} in ${Date.now() - t} ms  ${res.ok ? `${buf.length} bytes` : new TextDecoder().decode(buf).slice(0, 200)}`);
  } catch (e) { console.log(`speak ${label}: ${e.message}`); }
}

await transcribe("plain", {});
await transcribe("+session_id +languages", { session_id: session.session_id, languages: session.languages.join(",") });
await transcribe("+language=en", { language: "en" });
await speak("en plain", "The volume is now 45.", {});
await speak("en +language +session", "The volume is now 45.", { language: "en", session_id: session.session_id, languages: session.languages });
await speak("zh plain", "音量已調到 45。", {});
await speak("zh +language", "音量已調到 45。", { language: "zh", session_id: session.session_id, languages: session.languages });
