import { describe, expect, it } from "vitest";
import { Agent } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createScriptedClient } from "@hearthkit/llm-connectors";
import type { VoicePipeline } from "@hearthkit/platform-api";
import { createQuestions, questionFor, spokenAnswer, type Questions } from "./spoken-confirm.js";
import { spokenGuessRule, type Utterance } from "./spoken-guess.js";
import { answerTurn, listenForever } from "./voice-loop.js";

describe("spokenAnswer", () => {
  it("takes a whole utterance that is a yes or a no, as a recogniser writes it", () => {
    for (const yes of ["Yes.", "yes", "Yeah!", "OK", "Okay.", "Sure.", "Yes, please.", "Go ahead.", "Do it.", "好", "好的。", "是的", "對", "对", "可以", "沒問題", "没问题", "Try again."]) {
      expect(spokenAnswer(yes), yes).toBe("yes");
    }
    for (const no of ["No.", "no", "Nope", "No, thanks.", "Don't.", "Cancel.", "Never mind.", "不要", "不用了。", "取消", "算了"]) {
      expect(spokenAnswer(no), no).toBe("no");
    }
  });

  it("is not an answer when anything else was said with it", () => {
    for (const other of ["Yes, and turn it up", "no way that is true", "好不好", "yesterday", "Thank you.", "", "不要緊", "switch to HDMI 3"]) {
      expect(spokenAnswer(other), other).toBeUndefined();
    }
  });
});

describe("questionFor", () => {
  it("is short, names what was asked, and is in the language of the sentence", () => {
    expect(questionFor({ name: "set_input_source", args: { source: "hdmi3" } }, false)).toBe("Switch to HDMI 3? Say yes or no.");
    expect(questionFor({ name: "set_input_source", args: { source: "hdmi3" } }, true)).toBe("要切換到 HDMI 3 嗎？請說「好」或「不要」。");
    expect(questionFor({ name: "cec_power_off_tv", args: {} }, false)).toBe("Turn off the TV? Say yes or no.");
    expect(questionFor({ name: "cec_power_off_ps5", args: {} }, true)).toBe("要關閉 ps5 嗎？請說「好」或「不要」。");
    expect(questionFor({ name: "launch_app", args: { appId: "netflix" } }, false)).toBe("Open netflix? Say yes or no.");
    expect(questionFor({ name: "something_else", args: {} }, false)).toBe("Shall I go ahead with something_else? Say yes or no.");
  });
});

describe("a question and its answer", () => {
  const spoken = (text: string): Utterance => ({ text });
  const hdmi3 = { name: "set_input_source", args: { source: "hdmi3" } };

  it("a spoken turn's confirmation is declined, asked aloud, and a yes approves exactly that request", () => {
    const q = createQuestions();
    const first = q.begin("switch to HDMI 3", spoken("switch to HDMI 3"));
    expect(first.command).toBe("switch to HDMI 3");
    expect(q.confirm(hdmi3)).toBe(false);
    expect(q.end({ retry: false })).toBe("Switch to HDMI 3? Say yes or no.");
    expect(q.pending()).toBe(true);

    const second = q.begin("Yes.", spoken("Yes."));
    expect(second.command).toBe("switch to HDMI 3");            // the sentence the question was about, not "Yes."
    expect(second.utterance?.text).toBe("switch to HDMI 3");    // and the gate judges those words, not the yes
    expect(q.confirm({ name: "set_input_source", args: { source: "hdmi3" } })).toBe(true);
    expect(q.confirm({ name: "set_input_source", args: { source: "hdmi1" } })).toBe(false);   // not what was asked about
    expect(q.confirm({ name: "cec_power_off_tv", args: {} })).toBe(false);
    q.end({ retry: false });
  });

  it("a no changes nothing and says so, in the language of the question", () => {
    const q = createQuestions();
    q.begin("切到 HDMI 3", spoken("切到 HDMI 3"));
    q.confirm(hdmi3);
    expect(q.end({ retry: false })).toBe("要切換到 HDMI 3 嗎？請說「好」或「不要」。");
    expect(q.begin("不要", spoken("不要")).reply).toBe("好，沒有變更。");
    expect(q.pending()).toBe(false);
    expect(q.confirm(hdmi3)).toBeUndefined();                   // no turn is in progress
  });

  // 2026-11-13: the owner's "yes" was written `есть`, the question was dropped, and the model replied in Russian.
  it("an answer that was not understood is asked for once more, and the question is kept", () => {
    const q = createQuestions();
    q.begin("switch to HDMI 3", spoken("switch to HDMI 3"));
    q.confirm(hdmi3);
    q.end({ retry: false });
    expect(q.language()).toBe("en");
    const again = q.begin("есть", spoken("есть"));
    expect(again.reply).toBe("Sorry — yes or no?");
    expect(q.end({ retry: false })).toBeUndefined();
    expect(q.pending()).toBe(true);                             // still waiting; the loop re-opens the recogniser
    const yes = q.begin("Yes.", spoken("Yes."));
    expect(yes.command).toBe("switch to HDMI 3");
    expect(q.confirm(hdmi3)).toBe(true);
    q.end({ retry: false });
    expect(q.language()).toBeUndefined();
  });

  it("is asked again only once, and in the language of the question", () => {
    const q = createQuestions();
    q.begin("切到 HDMI 3", spoken("切到 HDMI 3"));
    q.confirm(hdmi3);
    q.end({ retry: false });
    expect(q.language()).toBe("zh");
    expect(q.begin("Chinese letter", spoken("Chinese letter")).reply).toBe("抱歉，請說「好」或「不要」。");
    const second = q.begin("still nothing", spoken("still nothing"));
    expect(second.reply).toBeUndefined();                       // now it is a sentence of its own
    expect(second.command).toBe("still nothing");
    q.end({ retry: false });
    expect(q.pending()).toBe(false);
  });

  it("anything else drops the question and is a sentence of its own", () => {
    const q = createQuestions();
    q.begin("switch to HDMI 3", spoken("switch to HDMI 3"));
    q.confirm(hdmi3);
    q.end({ retry: false });
    const next = q.begin("turn it down", spoken("turn it down"));
    expect(next).toEqual({ command: "turn it down", utterance: { text: "turn it down" } });
    q.end({ retry: false });
    expect(q.begin("yes", spoken("yes")).command).toBe("yes");  // the question is gone; this yes answers nothing
  });

  it("lapses: a yes after the window is not consent", () => {
    let t = 0;
    const q = createQuestions({ now: () => t, windowMs: 30_000 });
    q.begin("switch to HDMI 3", spoken("switch to HDMI 3"));
    q.confirm(hdmi3);
    q.end({ retry: false });
    t = 12_000; q.spoken();                                     // the question took twelve seconds to be said
    t = 41_000; expect(q.pending()).toBe(true);                 // 29 s after it was heard
    t = 42_001; expect(q.pending()).toBe(false);
    expect(q.begin("yes", spoken("yes")).command).toBe("yes");
    expect(q.confirm(hdmi3)).toBe(false);
  });

  it("a typed turn is not ours to answer — the terminal asks, as before", () => {
    const q = createQuestions();
    q.begin("switch to HDMI 3", undefined);
    expect(q.confirm(hdmi3)).toBeUndefined();
    expect(q.end({ retry: false })).toBeUndefined();
    expect(q.pending()).toBe(false);
  });

  it("\"Shall I try again?\" waits for an answer too, and a yes re-runs the sentence with the consent it had", () => {
    const q = createQuestions();
    q.begin("switch to HDMI 3", spoken("switch to HDMI 3"));
    q.confirm(hdmi3);
    q.end({ retry: false });
    q.begin("yes", spoken("yes"));
    expect(q.confirm(hdmi3)).toBe(true);
    expect(q.end({ retry: true })).toBeUndefined();             // the summary already ends with the question
    expect(q.pending()).toBe(true);
    expect(q.begin("好", spoken("好")).command).toBe("switch to HDMI 3");
    expect(q.confirm(hdmi3)).toBe(true);
  });

  it("a turn that threw leaves no question behind", () => {
    const q = createQuestions();
    q.begin("switch to HDMI 3", spoken("switch to HDMI 3"));
    q.confirm(hdmi3);
    q.abandon();
    expect(q.end({ retry: false })).toBeUndefined();
    expect(q.pending()).toBe(false);
  });
});

/** The turn as `main.ts` runs it, against the real agent on the in-memory television. */
async function livingRoom() {
  const platform = createWebAdapter();
  await platform.init();
  await platform.system.setInputSource("hdmi1");
  const questions = createQuestions();
  let now: Utterance | undefined;
  const agent = new Agent({
    platform, llm: createScriptedClient(),
    confirm: async (req) => questions.confirm(req) ?? false,     // no terminal in a test: a typed turn is declined
  });
  agent.policy.add(spokenGuessRule(() => now));
  await agent.probeCapabilities();
  const turn = async (said: string, typed = false): Promise<string> => {
    const start = questions.begin(said, typed ? undefined : { text: said });
    now = start.utterance;
    try {
      const result = start.reply !== undefined ? { text: start.reply, retry: false } : await answerTurn(agent, start.command);
      return questions.end(result) ?? result.text;
    } finally {
      now = undefined;
      questions.abandon();
      questions.spoken();
    }
  };
  return { platform, questions, turn };
}

describe("a spoken input switch, end to end on the in-memory television", () => {
  it("asks, changes nothing until the yes, then switches and reads it back", async () => {
    const r = await livingRoom();
    expect(await r.turn("switch to HDMI 2")).toBe("Switch to HDMI 2? Say yes or no.");
    expect(await r.platform.system.getInputSource()).toBe("hdmi1");
    expect(await r.turn("Yes.")).toMatch(/^Done: tv\.input\.switch\(source=hdmi2\)/);
    expect(await r.platform.system.getInputSource()).toBe("hdmi2");
    expect(r.questions.pending()).toBe(false);
  });

  it("a no leaves the input where it was", async () => {
    const r = await livingRoom();
    expect(await r.turn("切到 HDMI 2")).toBe("要切換到 HDMI 2 嗎？請說「好」或「不要」。");
    expect(await r.turn("不要")).toBe("好，沒有變更。");
    expect(await r.platform.system.getInputSource()).toBe("hdmi1");
  });

  it("a yes with no question waiting switches nothing", async () => {
    const r = await livingRoom();
    await r.turn("yes");
    expect(await r.platform.system.getInputSource()).toBe("hdmi1");
  });

  it("a typed turn is not asked aloud", async () => {
    const r = await livingRoom();
    expect(await r.turn("switch to HDMI 2", true)).not.toMatch(/Say yes or no/);
    expect(r.questions.pending()).toBe(false);
    expect(await r.platform.system.getInputSource()).toBe("hdmi1");
  });
});

describe("the voice loop while a question waits", () => {
  function microphone(utterances: string[]) {
    const listeners = new Set<(text: string, isFinal: boolean) => void>();
    let i = 0;
    let resolveDone: () => void = () => {};
    const done = new Promise<void>((r) => { resolveDone = r; });
    const voice: VoicePipeline = {
      startListening: async () => {
        const text = utterances[i++];
        if (text === undefined) { resolveDone(); await new Promise(() => {}); }
        await Promise.resolve();
        for (const cb of listeners) cb(text!, true);
      },
      stopListening: async () => {},
      onTranscript: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
      onListeningEnd: () => () => {},
      speak: async () => {},
    };
    return { voice, done };
  }
  const settle = () => new Promise((r) => setTimeout(r, 30));

  /** A stand-in for the turn: the first sentence leaves a question, an answer closes it. */
  function asker(): { questions: Pick<Questions, "pending">; handle: (c: string) => Promise<void>; handled: string[] } {
    let waiting = false;
    const handled: string[] = [];
    return {
      questions: { pending: () => waiting },
      handled,
      handle: async (c) => { handled.push(c); waiting = !spokenAnswer(c); },
    };
  }

  it("without a detector, a bare yes is taken without the wake word — and nothing else is", async () => {
    const a = asker();
    const { voice, done } = microphone(["yes", "hearth, switch to HDMI 3", "the film is good", "Yes.", "yes"]);
    const trace: string[] = [];
    const loop = listenForever(voice, a.handle, { wakeWord: "hearth", expectingAnswer: a.questions.pending, trace: (l) => trace.push(l) });
    await done; await settle(); await loop.stop();
    expect(a.handled).toEqual(["switch to HDMI 3", "Yes."]);
    expect(trace).toEqual([
      "  🎤 (not for me) yes",                    // no question was waiting
      "  🎤 hearth, switch to HDMI 3",
      "  🎤 (not for me) the film is good",       // a question was waiting, and this is not an answer
      "  🎤 Yes.",
      "  🎤 (not for me) yes",                    // answered already
    ]);
  });

  it("with a detector, the recogniser is re-opened for the answer and not after it", async () => {
    const a = asker();
    const { voice, done } = microphone(["switch to HDMI 3", "yes"]);
    let rearmed = 0;
    const loop = listenForever(voice, a.handle, { wakeWord: "hearth", addressed: true, expectingAnswer: a.questions.pending, onBareWake: () => { rearmed++; } });
    await done; await settle(); await loop.stop();
    expect(a.handled).toEqual(["switch to HDMI 3", "yes"]);
    expect(rearmed).toBe(1);
  });
});
