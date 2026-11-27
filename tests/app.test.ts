// App（状態と操作）のテスト。答える・設定を変える・資格を変える・日付をまたぐ・受け取る
import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/day";
import { dailyQuestionId, groupTag, signalAt } from "../src/lib/schedule";
import { encodeResult, parseIncoming, type SharedResult } from "../src/lib/share";
import { KEYS, memoryKeyValue } from "../src/lib/storage";
import { fakeQuestions, makeApp, presetSettings, WINDOW } from "./helpers";

const DAY = "2026-11-27";
const SIGNAL = signalAt("g1", DAY, WINDOW).getTime();
const MIN = 60_000;

describe("今日の 1 問に答える", () => {
  it("合図の前は答えられない", async () => {
    const { app, clock } = await makeApp({ clock: { t: SIGNAL - 5 * MIN } });
    expect(app.phase()).toBe("waiting");
    const q = app.todayQuestion();
    expect(q).toBeDefined();
    expect(app.answerToday([0], { day: DAY, qid: q?.id ?? "" })).toBeUndefined();
    clock.t = SIGNAL - 1;
    expect(app.answerToday([0], { day: DAY, qid: q?.id ?? "" })).toBeUndefined();
    expect(app.records).toHaveLength(0);
  });

  it("合図から 10 分以内は定刻。表示中の日付・問題と合わなければ断る。2 回目は断る", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + 2 * MIN } });
    expect(app.phase()).toBe("now");
    const q = app.todayQuestion();
    if (!q) throw new Error("問題がない");
    expect(app.answerToday([0], { day: DAY, qid: "saa-999" })).toBeUndefined();
    expect(app.answerToday([0], { day: addDays(DAY, -1), qid: q.id })).toBeUndefined();
    expect(app.answerToday([9], { day: DAY, qid: q.id })).toBeUndefined();
    const rec = app.answerToday(q.answer, { day: DAY, qid: q.id });
    expect(rec).toMatchObject({ status: "ontime", minutesAfter: 2, correct: true, cert: "saa", tag: groupTag("g1") });
    expect(app.answerToday(q.answer, { day: DAY, qid: q.id })).toBeUndefined();
    expect(app.phase()).toBe("answered");
  });

  it("答えるまでの秒数は、最初に問題を出した時刻から数える（開き直しても数え直さない）", async () => {
    const clock = { t: SIGNAL + MIN };
    const first = await makeApp({ clock });
    first.app.markShown();
    clock.t += 40_000;
    const again = await makeApp({ kv: first.kv, clock });
    again.app.markShown();
    clock.t += 20_000;
    const q = again.app.todayQuestion();
    const rec = again.app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    expect(rec?.seconds).toBe(60);
  });
});

describe("その日の途中で設定を変えても、今日の合図と問題は変わらない", () => {
  it("遅刻中に合言葉を変えても、問題は引き直せない", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + 30 * MIN } });
    const before = app.todayQuestion()?.id;
    app.updateSettings({ group: "other-group" });
    expect(app.todayQuestion()?.id).toBe(before);
    expect(app.signalFor(DAY).getTime()).toBe(SIGNAL);
  });

  it("遅刻中に時間帯を動かしても、合図はやり直せない（定刻にならない）", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + 30 * MIN } });
    app.updateSettings({ windowStart: 23 * 60, windowEnd: 24 * 60 });
    expect(app.phase()).toBe("late");
    const q = app.todayQuestion();
    const rec = app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    expect(rec?.status).toBe("late");
  });

  it("資格を変えても、今日の問題は合図の時点の資格のまま", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + 3 * MIN } });
    const q = app.todayQuestion();
    app.updateSettings({ cert: "ap" });
    await app.loadQuestions("ap");
    expect(app.todayQuestion()?.id).toBe(q?.id);
    expect(app.todayCert()).toBe("saa");
    const rec = app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    expect(rec?.cert).toBe("saa");
  });

  it("開き直しても固定は残る", async () => {
    const clock = { t: SIGNAL + 30 * MIN };
    const first = await makeApp({ clock });
    const qid = first.app.todayQuestion()?.id;
    first.app.updateSettings({ group: "zzz", windowStart: 600, windowEnd: 660 });
    const again = await makeApp({ kv: first.kv, clock });
    expect(again.app.todayQuestion()?.id).toBe(qid);
    expect(again.app.signalFor(DAY).getTime()).toBe(SIGNAL);
  });

  it("合図の前に変えた設定は、今日から使う", async () => {
    const { app } = await makeApp({ clock: { t: Date.UTC(2026, 10, 26, 23, 0) } }); // 8:00 JST
    expect(app.phase()).toBe("waiting");
    app.updateSettings({ group: "g2" });
    expect(app.signalFor(DAY).getTime()).toBe(signalAt("g2", DAY, WINDOW).getTime());
  });

  it("次の日からは新しい設定で決まる", async () => {
    const clock = { t: SIGNAL + 30 * MIN };
    const { app } = await makeApp({ clock });
    app.updateSettings({ group: "g2" });
    const next = addDays(DAY, 1);
    clock.t = Date.UTC(2026, 10, 27, 22, 0); // 翌日 7:00 JST
    expect(app.today()).toBe(next);
    expect(app.signalFor(next).getTime()).toBe(signalAt("g2", next, WINDOW).getTime());
    const ids = fakeQuestions("saa").map((q) => q.id);
    expect(app.todayQuestion()?.id).toBe(dailyQuestionId("g2", "saa", next, ids));
  });
});

describe("答えたあとに資格を変える", () => {
  it("開き直しても、今日の画面に答えた問題が出る（その資格の問題も読み込む）", async () => {
    const clock = { t: SIGNAL + MIN };
    const first = await makeApp({ clock });
    const q = first.app.todayQuestion();
    first.app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    first.app.updateSettings({ cert: "ap" });
    const again = await makeApp({ kv: first.kv, clock });
    expect(again.app.settings.cert).toBe("ap");
    expect(again.fetched).toContain("saa");
    expect(again.app.todayQuestion()?.id).toBe(q?.id);
    expect(again.app.phase()).toBe("answered");
  });
});

describe("日付をまたぐ", () => {
  it("次の日は待つ状態に戻り、連続日数は続いている", async () => {
    const clock = { t: SIGNAL + MIN };
    const { app } = await makeApp({ clock });
    const q = app.todayQuestion();
    app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    expect(app.streak().current).toBe(1);
    clock.t = Date.UTC(2026, 10, 27, 22, 0); // 翌日 7:00 JST
    expect(app.phase()).toBe("waiting");
    expect(app.todayRecord()).toBeUndefined();
    expect(app.streak().current).toBe(1);
    // 前の日の画面のまま答えようとしても断る
    expect(app.answerToday([0], { day: DAY, qid: q?.id ?? "" })).toBeUndefined();
  });
});

describe("保存されていた設定の検査", () => {
  it("未来の使い始めの日は今日に切り詰める（出席簿が壊れない）", async () => {
    const { app } = await makeApp({
      clock: { t: SIGNAL + MIN },
      settings: presetSettings({ installedAt: 4102444800000, firstDay: "2100-01-01" }),
    });
    expect(app.settings.firstDay).toBe(DAY);
    expect(app.marks(7).at(-1)?.day).toBe(DAY);
  });

  it("壊れた設定は退避して知らせる", async () => {
    const kv = memoryKeyValue({ [KEYS.settings]: "{broken" });
    const { app, warnings } = await makeApp({ kv });
    expect(app.settings.group).toMatch(/^[a-z2-9]{6}$/);
    expect(kv.getItem(`${KEYS.settings}.broken`)).toBe("{broken");
    expect(warnings.some((w) => w.includes("設定"))).toBe(true);
  });

  it("保存に失敗したら知らせる", async () => {
    const base = memoryKeyValue({ [KEYS.settings]: JSON.stringify(presetSettings()) });
    const kv = {
      getItem: base.getItem,
      removeItem: base.removeItem,
      setItem: (k: string, v: string) => {
        if (k === KEYS.records) throw new Error("quota");
        base.setItem(k, v);
      },
    };
    const { app, warnings } = await makeApp({ kv, clock: { t: SIGNAL + MIN } });
    const q = app.todayQuestion();
    app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    expect(warnings.some((w) => w.includes("保存できませんでした"))).toBe(true);
  });
});

describe("友達の結果を受け取る", () => {
  const ids = fakeQuestions("saa").map((q) => q.id);
  const todayQid = dailyQuestionId("g1", "saa", DAY, ids);
  const base: SharedResult = {
    nickname: "そら",
    from: "sora000001",
    cert: "saa",
    day: DAY,
    qid: todayQid,
    chosen: [0],
    correct: true,
    status: "ontime",
    minutesAfter: 1,
    seconds: 30,
    streak: 3,
    groupTag: groupTag("g1"),
  };
  const link = (r: SharedResult) => parseIncoming(`#f=${encodeResult(r)}`);

  it("正誤は手元の正解で計算し直す", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + MIN } });
    const q = fakeQuestions("saa").find((x) => x.id === todayQid);
    const wrong = [((q?.answer[0] ?? 0) + 1) % 4];
    const inc = link({ ...base, chosen: wrong, correct: true });
    if (!inc) throw new Error("読めない");
    await app.receive(inc);
    expect(app.friends[0]?.correct).toBe(false);
  });

  it("同じ合言葉で、その日の 1 問と違う問題の結果は受け取らない", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + MIN } });
    const other = ids.find((id) => id !== todayQid) as string;
    const inc = link({ ...base, qid: other });
    if (!inc) throw new Error("読めない");
    expect(await app.receive(inc)).toMatch(/受け取れませんでした/);
    expect(app.friends).toHaveLength(0);
  });

  it("名前がなくても、端末が違えば別の人として残る。自分のリンクは入れない", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + MIN } });
    for (const from of ["aaaaaaaaaa", "bbbbbbbbbb"]) {
      const inc = link({ ...base, nickname: "", from });
      if (inc) await app.receive(inc);
    }
    expect(app.friends).toHaveLength(2);
    const mine = link({ ...base, from: "testdev001" });
    if (mine) await app.receive(mine);
    expect(app.friends).toHaveLength(2);
  });

  it("知らない資格・手元にない問題は受け取らない", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + MIN } });
    const a = link({ ...base, cert: "zzz" });
    const b = link({ ...base, qid: "saa-999", groupTag: "" });
    if (a) await app.receive(a);
    if (b) await app.receive(b);
    expect(app.friends).toHaveLength(0);
  });

  it("自分の結果のリンクには、端末 ID と合言葉の目印が入る（合言葉そのものは入らない）", async () => {
    const { app } = await makeApp({ clock: { t: SIGNAL + MIN } });
    const q = app.todayQuestion();
    const rec = app.answerToday([0], { day: DAY, qid: q?.id ?? "" });
    if (!rec) throw new Error("答えられない");
    const url = app.shareUrl(rec);
    const inc = parseIncoming(url);
    expect(inc?.kind === "result" && inc.result).toMatchObject({ from: "testdev001", groupTag: groupTag("g1") });
    const code = url.slice(url.indexOf("#f=") + 3);
    expect(Buffer.from(code, "base64url").toString("utf8")).not.toContain('"g1"');
  });
});
