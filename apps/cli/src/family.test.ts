import { describe, expect, it } from "vitest";
import {
  answerPhones, cleanName, CODE_MINUTES, createFamily, createFamilyServer, pairingNotice, phoneAsked, readFamilyState, sayPaired, sayRemoteFix,
  type Family, type FamilyMember, type FamilyStore, type Phones,
} from "./family.js";
import { sayTo, simRoom } from "./sim-scenarios.js";
import type { SimFaults, SimState } from "./sim-tv.js";
import { restoreTelevision } from "./watch-tv.js";

/** A store that is a variable, and what was last written to it. */
const memory = (): FamilyStore & { file: unknown } => {
  const store = { file: undefined as unknown, load: async () => store.file, save: async (f: unknown) => { store.file = structuredClone(f); } };
  return store;
};
/** A family whose numbers and tokens are known, and whose clock is a variable. */
const household = (start = 1_800_000_000_000) => {
  const store = memory();
  const clock = { now: start };
  const told: string[] = [];
  let n = 0;
  const family = createFamily({
    store, now: () => clock.now, code: () => "482917", token: () => `${"ab".repeat(15)}${String(++n).padStart(2, "0")}`,
    onPaired: (m) => { told.push(`paired ${m.name}`); }, onNumberGone: () => { told.push("number gone"); },
  });
  return { family, store, clock, told };
};
/** The door as main.ts hands it to a turn: with an address, and a screen that holds the number up or not. */
const door = (family: Family, o: { address?: string; onScreen?: boolean; served?: boolean } = {}): Phones => {
  const whole = (n: { code: string; minutes: number } | undefined) => (n ? { ...n, ...(o.address ? { address: o.address } : {}), ...(o.onScreen ? { onScreen: true } : {}) } : undefined);
  return { begin: () => (o.served === false ? undefined : whole(family.begin())), again: () => whole(family.waiting()), forgetAll: () => family.forgetAll() };
};

describe("the sentences that open and close the door, said in the room", () => {
  it("takes asking to pair a phone, and asking to forget them all", () => {
    for (const s of ["配對手機", "我要配對手機", "幫我配對手機", "連結手機", "新增一支手機", "手機配對", "小爐，配對手機。", "pair a phone", "Pair my phone", "add another phone", "please connect a phone"]) {
      expect(phoneAsked(s), s).toBe("pair");
    }
    for (const s of ["取消手機配對", "取消所有手機配對", "刪除全部的手機", "忘記手機", "forget all phones", "unpair every phone", "remove the phone".replace("the ", "")]) {
      expect(phoneAsked(s), s).toBe("forget");
    }
  });

  it("is not every sentence with a phone in it", () => {
    for (const s of ["手機", "我的手機在哪裡", "打電話給手機", "把手機的畫面投到電視", "配對藍牙耳機", "call my phone", "pair the remote", "where is my phone"]) {
      expect(phoneAsked(s), s).toBeUndefined();
    }
  });

  it("says the number digit by digit with where to type it — and the record does not hold the number", async () => {
    const { family } = household();
    const phones = door(family, { address: "http://192.0.2.7:8421" });
    const zh = await answerPhones("配對手機", phones, "zh");
    expect(zh?.text).toBe("配對號碼是 4 8 2 9 1 7。請讓手機連上家裡的 Wi-Fi，打開 http://192.0.2.7:8421 ，輸入這個號碼。號碼 10 分鐘內有效，只能用一次。");
    expect(zh?.record.join(" ")).not.toContain("482917");
    expect((await answerPhones("pair a phone", phones, "en"))?.text)
      .toBe("The pairing number is 4 8 2 9 1 7. With the phone on the home Wi-Fi, open http://192.0.2.7:8421 and enter it. It works once, for 10 minutes.");
  });

  it("a box that is not serving the page says so instead of giving a number nothing will take", async () => {
    const { family } = household();
    const off = door(family, { served: false });
    expect((await answerPhones("配對手機", off, "zh"))?.text).toBe("家人頁面還沒有打開，所以現在不能配對手機。請用 --family-page 重新執行 hearth setup。");
    expect((await family.pair("482917", "小明"))).toEqual({ refused: "no-code" });
  });

  it("is the box's to answer: nothing is sent to the set and no model is asked", async () => {
    const { family } = household();
    const { agent, sim } = await simRoom();
    const run = await sayTo(agent, sim, "配對手機", { phones: door(family) });
    expect(run.reply).toMatch(/^配對號碼是 4 8 2 9 1 7。請在手機上打開家人頁面，輸入這個號碼。/);
    expect(run.sent).toEqual([]);
  });

  it("forgetting says how many were let go, and they are", async () => {
    const { family } = household();
    const phones = door(family);
    expect((await answerPhones("取消手機配對", phones, "zh"))?.text).toBe("目前沒有配對的手機。");
    family.begin();
    const paired = await family.pair("482917", "小明");
    if ("refused" in paired) throw new Error(paired.refused);
    expect((await answerPhones("forget all phones", phones, "en"))?.text).toBe("One phone is unpaired. It can no longer see the television or press the button.");
    expect(await family.member(paired.token)).toBeUndefined();
  });
});

describe("a number somebody has to copy by hand", () => {
  it("is heard as six digits with a pause between each, twice, and no address when a screen is holding it", async () => {
    const { family } = household();
    const told = await answerPhones("配對手機", door(family, { address: "http://192.0.2.7:8421", onScreen: true }), "zh");
    expect(told?.spoken).toBe("配對號碼是：4、8、2、9、1、7。再一次：4、8、2、9、1、7。號碼和網址都留在電視上，慢慢打。");
    expect(told?.spoken).not.toContain("http");
    expect(told?.text).toContain("http://192.0.2.7:8421");            // what is read still says where
    expect(told?.text).toMatch(/號碼會留在電視上。$/);
    expect((await answerPhones("pair a phone", door(family, { address: "http://192.0.2.7:8421", onScreen: true }), "en"))?.spoken)
      .toBe("The pairing number is: 4, 8, 2, 9, 1, 7. Once more: 4, 8, 2, 9, 1, 7. The number and the address stay on the television. Take your time.");
  });

  it("with no screen to hold it the address is said once, after the number, with how to hear it again", async () => {
    const { family } = household();
    expect((await answerPhones("配對手機", door(family, { address: "http://192.0.2.7:8421" }), "zh"))?.spoken)
      .toBe("配對號碼是：4、8、2、9、1、7。再一次：4、8、2、9、1、7。請在手機上打開 http://192.0.2.7:8421 。沒聽清楚可以說「再說一次」。");
  });

  it("the line a screen holds up is the number in two groups and where to type it", () => {
    expect(pairingNotice({ code: "482917", minutes: 10, address: "http://192.0.2.7:8421" }, "zh")).toBe("手機配對號碼　482 917　　手機打開 http://192.0.2.7:8421");
    expect(pairingNotice({ code: "482917", minutes: 10 }, "en")).toBe("Phone pairing number  482 917");
  });

  it("said again it is the same number, with the minutes it has left — a new one would void the one being typed", async () => {
    const { family, clock } = household();
    const phones = door(family, { onScreen: true });
    await answerPhones("配對手機", phones, "zh");
    clock.now += 6 * 60_000 + 5_000;
    for (const s of ["再說一次", "太快了", "我沒聽清楚", "號碼再說一次", "配對號碼是多少"]) {
      const again = await answerPhones(s, phones, "zh");
      expect(again?.spoken, s).toBe("4、8、2、9、1、7。再一次：4、8、2、9、1、7。號碼和網址都留在電視上，慢慢打。");
      expect(again?.text, s).toContain("號碼 4 分鐘內有效");
      expect(again?.record.join(" "), s).not.toContain("482917");
    }
    expect((await answerPhones("say it again", phones, "en"))?.spoken).toMatch(/^4, 8, 2, 9, 1, 7\. Once more: 4, 8, 2, 9, 1, 7\./);
    expect("token" in await family.pair("482917", "小明")).toBe(true);   // and it still lets a phone in
  });

  it("\"again\" means the number only while one is waiting; named outright with none waiting, it says there is none", async () => {
    const { family, clock } = household();
    const phones = door(family);
    for (const s of ["再說一次", "太快了", "again", "say that again"]) expect(await answerPhones(s, phones, "zh"), s).toBeUndefined();
    expect((await answerPhones("號碼再說一次", phones, "zh"))?.text).toBe("現在沒有在等配對的號碼。要配對手機，請說「配對手機」。");
    expect(phoneAsked("再說一次")).toBeUndefined();
    expect(phoneAsked("再說一次", true)).toBe("again");
    family.begin();
    clock.now += CODE_MINUTES * 60_000 + 1;
    expect(await answerPhones("再說一次", phones, "zh")).toBeUndefined();   // an expired number is not waiting
  });

  it("the room is told when a phone is let in, and the screen when the number is no longer good", async () => {
    const used = household();
    used.family.begin();
    await used.family.pair("482917", "小明");
    expect(used.told).toEqual(["number gone", "paired 小明"]);
    expect(sayPaired("小明", "zh")).toBe("小明的手機配對好了。");
    expect(sayPaired("Ann", "en")).toBe("Ann's phone is paired.");

    const locked = household();
    locked.family.begin();
    for (let i = 0; i < 5; i++) await locked.family.pair("000000", "x");
    expect(locked.told).toEqual(["number gone"]);
    expect(locked.family.waiting()).toBeUndefined();

    const late = household();
    late.family.begin();
    late.clock.now += CODE_MINUTES * 60_000 + 1;
    await late.family.pair("482917", "小明");
    expect(late.told).toEqual(["number gone"]);

    const letGo = household();
    letGo.family.begin();
    await letGo.family.forgetAll();
    expect(letGo.told).toEqual(["number gone"]);
    await letGo.family.forgetAll();
    expect(letGo.told).toEqual(["number gone"]);   // nothing was waiting the second time
  });
});

describe("pairing: the number is the proof of having been in the room", () => {
  it("lets a phone in once, keeps a hash and never the token, and the number is then spent", async () => {
    const { family, store } = household();
    family.begin();
    const paired = await family.pair("482 917", " 小明 ");
    if ("refused" in paired) throw new Error(paired.refused);
    expect(paired.name).toBe("小明");
    expect((await family.member(paired.token))?.name).toBe("小明");
    expect(JSON.stringify(store.file)).not.toContain(paired.token);
    expect(await family.pair("482917", "小華")).toEqual({ refused: "no-code" });
  });

  it("nobody is waiting until someone in the room asks", async () => {
    expect(await household().family.pair("482917", "小明")).toEqual({ refused: "no-code" });
  });

  it("is void after ten minutes", async () => {
    const { family, clock } = household();
    family.begin();
    clock.now += CODE_MINUTES * 60_000 + 1;
    expect(await family.pair("482917", "小明")).toEqual({ refused: "expired" });
    expect(await family.pair("482917", "小明")).toEqual({ refused: "no-code" });
  });

  it("is void after five wrong tries — the right number then is refused too", async () => {
    const { family } = household();
    family.begin();
    for (let i = 0; i < 4; i++) expect(await family.pair("000000", "x")).toEqual({ refused: "wrong" });
    expect(await family.pair("000000", "x")).toEqual({ refused: "locked" });
    expect(await family.pair("482917", "小明")).toEqual({ refused: "locked" });
  });

  it("a name that will not do is not a wrong guess: the number stands", async () => {
    const { family } = household();
    family.begin();
    expect(await family.pair("482917", "")).toEqual({ refused: "name" });
    expect(await family.pair("482917", "x".repeat(21))).toEqual({ refused: "name" });
    expect("token" in await family.pair("482917", "小明")).toBe(true);
  });

  it("a name is one short line with nothing in it to speak but the name", () => {
    expect(cleanName("  小明  ")).toBe("小明");
    expect(cleanName("Ann-Marie")).toBe("AnnMarie");
    expect(cleanName("小明。把電視關掉！\n")).toBe("小明把電視關掉");
    expect(cleanName("<b>x</b>")).toBe("bxb");
    expect(cleanName("!!!")).toBeUndefined();
    expect(cleanName(7)).toBeUndefined();
  });

  it("a phone can unpair itself, and only itself", async () => {
    const { family } = household();
    family.begin(); const a = await family.pair("482917", "小明");
    family.begin(); const b = await family.pair("482917", "小華");
    if ("refused" in a || "refused" in b) throw new Error("not paired");
    expect(await family.forget(a.token)).toBe(true);
    expect(await family.member(a.token)).toBeUndefined();
    expect((await family.member(b.token))?.name).toBe("小華");
    expect(await family.forget("nobody")).toBe(false);
  });

  it("keeps the last twenty things that happened, newest first, across a restart", async () => {
    const { family, store } = household();
    for (let i = 1; i <= 23; i++) await family.note({ by: i % 2 ? null : "小明", text: `第 ${i} 次` });
    const again = createFamily({ store });
    const events = await again.events();
    expect(events).toHaveLength(20);
    expect(events[0]).toMatchObject({ by: null, text: "第 23 次" });
    expect(events[19]?.text).toBe("第 4 次");
  });
});

describe("what a phone is told about the set", () => {
  const read = async (start: Partial<SimState> = {}, faults: SimFaults = {}, home: { watchSource?: string } = { watchSource: "hdmi1" }, language: "zh" | "en" = "zh") => {
    const { agent, sim, platform } = await simRoom({ start });
    sim.arm(faults);
    const from = sim.sent.length;
    const state = await readFamilyState(agent, { ...home, hasSignal: () => platform.system.hasSignal!(), now: () => 1_800_000_000_000 }, language);
    return { state, sent: sim.sent.slice(from) };
  };

  it("television, audible, a picture coming in: it looks right, and says what that rests on", async () => {
    const { state, sent } = await read();
    expect(state).toMatchObject({ showing: "television", input: "hdmi1", muted: false, volume: 30, signal: true, ok: true, canFix: true });
    expect(state.sentence).toBe("電視看起來正常：開在 HDMI 1、沒有靜音、音量 30、有畫面進來。");
    expect(sent.filter((c) => c.startsWith("set"))).toEqual([]);   // looking changes nothing
    expect((await read({}, {}, { watchSource: "hdmi1" }, "en")).state.sentence).toBe("The television looks right: on HDMI 1, not muted, volume 30, a picture coming in.");
  });

  it("each thing that keeps television from being watched is named", async () => {
    expect((await read({ input: "hdmi3" })).state).toMatchObject({ ok: false, showing: "input", sentence: "電視現在在 HDMI 3，不是看電視的 HDMI 1。" });
    expect((await read({ muted: true })).state).toMatchObject({ ok: false, sentence: "電視是靜音。" });
    expect((await read({ volume: 2 })).state).toMatchObject({ ok: false, sentence: "音量只有 2。" });
    expect((await read({ input: "hdmi2", muted: true, volume: 0 })).state.sentence).toBe("電視現在在 HDMI 2，不是看電視的 HDMI 1。電視是靜音。音量只有 0。");
  });

  it("the set-top box being off is said as the one thing a phone cannot fix", async () => {
    const { state } = await read({ signal: false }, { noSignal: ["hdmi1"] });
    expect(state).toMatchObject({ ok: false, showing: "television", signal: false });
    expect(state.sentence).toBe("HDMI 1 沒有畫面進來，可能是機上盒沒有開。這個從這裡修不了，要請家裡的人看看機上盒的燈有沒有亮。");
  });

  it("inside an application it says so and never which — the state has nowhere to put a name", async () => {
    const { agent, sim, platform } = await simRoom();
    await sayTo(agent, sim, "open netflix");
    sim.state.input = "app";
    const state = await readFamilyState(agent, { watchSource: "hdmi1", hasSignal: () => platform.system.hasSignal!() }, "zh");
    expect(state).toMatchObject({ showing: "app", ok: false, sentence: "電視現在在應用程式的畫面，不是看電視的 HDMI 1。" });
    expect(state.input).toBeUndefined();
    expect(JSON.stringify(state).toLowerCase()).not.toMatch(/netflix|com\./);
  });

  it("a set that does not answer is not described from memory", async () => {
    const { state } = await read({ input: "hdmi3", muted: true }, { fail: { getInputSource: "no route", getMute: "no route", getVolume: "no route" } });
    expect(state.showing).toBeUndefined();
    expect(state.muted).toBeUndefined();
    expect(state.ok).toBeUndefined();
    expect(state.sentence).not.toMatch(/HDMI 3|靜音|正常/);
  });

  it("part of a reading is said as part of one, and is not called right", async () => {
    const { state } = await read({}, { fail: { getVolume: "no route" } });
    expect(state.ok).toBeUndefined();
    expect(state.sentence).toBe("只讀到一部分：開在 HDMI 1、沒有靜音。其他的現在讀不到。");
  });

  it("a household that has not said where television comes from: what was read, that it cannot be judged, and how to say", async () => {
    const { state } = await read({ input: "hdmi2" }, {}, {});
    expect(state).toMatchObject({ canFix: false, showing: "input" });
    expect(state.ok).toBeUndefined();
    expect(state.sentence).toMatch(/^電視開著：在 HDMI 2、沒有靜音、音量 30。還沒有人告訴 Hearth 這個家看電視是哪個畫面/);
    expect(state.sentence).toContain("「記住這是看電視的地方」");
  });
});

describe("the page, as a phone on the home network meets it", () => {
  /** The box: a simulated set, the family, and the server wired the way main.ts wires it, with what was said in the room kept. */
  const box = async (start: Partial<SimState> = {}, home: { watchSource?: string } = { watchSource: "hdmi1" }) => {
    const { agent, sim, platform } = await simRoom({ start });
    const { family } = household();
    const aloud: string[] = [];
    let hold: Promise<void> | undefined;
    const server = createFamilyServer({
      family, freshMs: 0,
      state: () => readFamilyState(agent, { ...home, hasSignal: () => platform.system.hasSignal!() }, "zh"),
      fix: async (member: FamilyMember) => {
        await hold;
        const result = home.watchSource
          ? await restoreTelevision(agent, { source: home.watchSource, confirmMs: 0, picture: { hasSignal: () => platform.system.hasSignal!(), settleMs: 0, lockMs: 0 } }, "zh")
          : { text: "不知道", record: [] };
        await family.note({ by: member.name, text: result.text });
        aloud.push(sayRemoteFix(member.name, result.text, "zh"));
        return { text: result.text };
      },
    });
    const port = await server.listen(0, "127.0.0.1");
    const call = async (method: string, path: string, o: { token?: string; body?: unknown; raw?: string } = {}) => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body !== undefined || o.raw !== undefined ? { "content-type": "application/json" } : {}) },
        ...(o.raw !== undefined ? { body: o.raw } : o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      });
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* the page is not JSON */ }
      return { status: res.status, text, json, headers: res.headers };
    };
    const pair = async (f: Family, name: string): Promise<string> => {
      f.begin();
      return String((await call("POST", "/api/pair", { body: { code: "482917", name } })).json.token);
    };
    return { agent, sim, family, server, call, aloud, pair: (name = "小明") => pair(family, name), holdFix: (p: Promise<void>) => { hold = p; } };
  };

  it("anyone on the network can open the page; it holds no state, loads nothing from elsewhere and is not cached", async () => {
    const b = await box();
    try {
      const page = await b.call("GET", "/");
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(page.headers.get("cache-control")).toBe("no-store");
      expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(page.text).toContain("把電視修好");
      expect(page.text).not.toMatch(/src="http|href="http|HDMI/);
    } finally { await b.server.close(); }
  });

  it("without a paired token nothing is told and nothing is done", async () => {
    const b = await box({ input: "hdmi3" });
    try {
      const from = b.sim.sent.length;
      expect((await b.call("GET", "/api/state")).status).toBe(401);
      expect((await b.call("GET", "/api/state", { token: "ab".repeat(16) })).status).toBe(401);
      expect((await b.call("POST", "/api/fix")).status).toBe(401);
      expect((await b.call("POST", "/api/fix", { token: "not a token" })).status).toBe(401);
      expect(b.sim.sent.slice(from)).toEqual([]);
      expect(b.sim.state.input).toBe("hdmi3");
      expect(b.aloud).toEqual([]);
    } finally { await b.server.close(); }
  });

  it("a wrong number is refused with why, and an oversized or broken body is just a wrong number", async () => {
    const b = await box();
    try {
      expect((await b.call("POST", "/api/pair", { body: { code: "482917", name: "小明" } })).json).toEqual({ refused: "no-code" });
      b.family.begin();
      const wrong = await b.call("POST", "/api/pair", { body: { code: "111111", name: "小明" } });
      expect(wrong.status).toBe(403);
      expect(wrong.json).toEqual({ refused: "wrong" });
      expect((await b.call("POST", "/api/pair", { raw: "{not json" })).json).toEqual({ refused: "wrong" });
      expect((await b.call("POST", "/api/pair", { raw: JSON.stringify({ code: "482917", name: "x".repeat(5000) }) })).json).toEqual({ refused: "wrong" });
    } finally { await b.server.close(); }
  });

  it("paired, a phone is told how the set is and what happened lately", async () => {
    const b = await box({ input: "hdmi3" });
    try {
      const token = await b.pair();
      await b.family.note({ by: null, text: "電視剛才在 HDMI 2，已經切回 HDMI 1。" });
      const told = await b.call("GET", "/api/state", { token });
      expect(told.status).toBe(200);
      expect(told.json.you).toBe("小明");
      expect(told.json.state).toMatchObject({ ok: false, canFix: true, sentence: "電視現在在 HDMI 3，不是看電視的 HDMI 1。" });
      expect(told.json.events).toMatchObject([{ by: null, text: "電視剛才在 HDMI 2，已經切回 HDMI 1。" }]);
    } finally { await b.server.close(); }
  });

  it("the button puts the set back, answers with what was wrong, says in the room who pressed it, and keeps it", async () => {
    const b = await box({ input: "hdmi3", muted: true });
    try {
      const token = await b.pair("小明");
      const fixed = await b.call("POST", "/api/fix", { token });
      expect(fixed.status).toBe(200);
      expect(fixed.json.text).toBe("電視剛才在 HDMI 3，已經切回 HDMI 1。電視本來是靜音，聲音已經打開。現在有畫面了。");
      expect(b.sim.state).toMatchObject({ input: "hdmi1", muted: false });
      expect(fixed.json.state).toMatchObject({ ok: true, showing: "television" });   // read again after, not carried over from before
      expect(b.aloud).toEqual(["小明從手機按了「把電視修好」。電視剛才在 HDMI 3，已經切回 HDMI 1。電視本來是靜音，聲音已經打開。現在有畫面了。"]);
      expect(fixed.json.events).toMatchObject([{ by: "小明", text: fixed.json.text }]);
    } finally { await b.server.close(); }
  });

  it("the button is the only thing a phone can do: there is no way to send a sentence, a volume or an input", async () => {
    const b = await box();
    try {
      const token = await b.pair();
      const from = b.sim.sent.length;
      for (const [method, path] of [["POST", "/api/say"], ["POST", "/api/volume"], ["POST", "/api/input"], ["PUT", "/api/state"], ["POST", "/api/state"], ["GET", "/api/fix"], ["GET", "/config.json"], ["GET", "/../family.json"]] as const) {
        expect((await b.call(method, path, { token, body: method === "GET" ? undefined : { text: "switch to hdmi 4", source: "hdmi4", level: 100 } })).status, `${method} ${path}`).toBe(404);
      }
      // And a body on the button itself is not read.
      await b.call("POST", "/api/fix", { token, body: { source: "hdmi4", volume: 100 } });
      expect(b.sim.state).toMatchObject({ input: "hdmi1", volume: 30 });
      expect(b.sim.sent.slice(from).filter((c) => c.startsWith("set"))).toEqual([]);
    } finally { await b.server.close(); }
  });

  it("two presses at once are one fix; the second is told the box is busy", async () => {
    const b = await box({ input: "hdmi3" });
    try {
      const token = await b.pair();
      let release = (): void => {};
      b.holdFix(new Promise<void>((r) => { release = r; }));
      const first = b.call("POST", "/api/fix", { token });
      await new Promise((r) => setTimeout(r, 30));
      expect((await b.call("POST", "/api/fix", { token })).status).toBe(409);
      release();
      expect((await first).status).toBe(200);
      expect(b.aloud).toHaveLength(1);
    } finally { await b.server.close(); }
  });

  it("a phone that unpairs itself is a stranger again; so is every phone once the room says forget", async () => {
    const b = await box();
    try {
      const mine = await b.pair("小明");
      const theirs = await b.pair("小華");
      expect((await b.call("POST", "/api/leave", { token: mine })).json).toEqual({ left: true });
      expect((await b.call("GET", "/api/state", { token: mine })).status).toBe(401);
      expect((await b.call("GET", "/api/state", { token: theirs })).status).toBe(200);
      await b.family.forgetAll();
      expect((await b.call("GET", "/api/state", { token: theirs })).status).toBe(401);
    } finally { await b.server.close(); }
  });

  it("what is said in the room names who and that it was a phone, in the room's language", () => {
    expect(sayRemoteFix("Ann", "It was muted; the sound is back on.", "en")).toBe("Ann pressed \"fix the television\" on a phone. It was muted; the sound is back on.");
  });
});
