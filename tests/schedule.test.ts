import { describe, expect, it } from "vitest";
import { addDays, atMinutes, dayKey, dayNumber, formatAfter, isDayKey } from "../src/lib/day";
import { hashString, seededRandom, shuffled } from "../src/lib/rng";
import {
  ANSWER_WINDOW_MS,
  dailyQuestionId,
  effectiveSignalAt,
  isCorrect,
  judgeTiming,
  normalizeWindow,
  phaseOf,
  signalAt,
  signalMinutes,
} from "../src/lib/schedule";

const W = { start: 9 * 60, end: 21 * 60 };

describe("日付", () => {
  it("ローカル時刻で日付を区切る（日本時間の 0:30 はその日）", () => {
    expect(process.env.TZ).toBe("Asia/Tokyo");
    expect(dayKey(new Date("2026-11-26T15:30:00Z"))).toBe("2026-11-27");
    expect(dayKey(new Date("2026-11-26T14:59:00Z"))).toBe("2026-11-26");
  });
  it("月・年をまたいで日を足せる", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(dayNumber("1970-01-02")).toBe(1);
  });
  it("合図から何分後かを読みやすく書く", () => {
    expect(formatAfter(0)).toBe("0分");
    expect(formatAfter(59)).toBe("59分");
    expect(formatAfter(60)).toBe("1時間");
    expect(formatAfter(408)).toBe("6時間48分");
  });
  it("あり得ない日付は日付として扱わない", () => {
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-2-3")).toBe(false);
    expect(isDayKey("2026-11-27")).toBe(true);
  });
});

describe("乱数", () => {
  it("同じ種なら同じ並び、違う種なら違う並び", () => {
    const a = seededRandom(hashString("x"));
    const b = seededRandom(hashString("x"));
    const c = seededRandom(hashString("y"));
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect([c(), c(), c()]).not.toEqual(xs);
    for (const v of xs) expect(v >= 0 && v < 1).toBe(true);
  });
  it("並べ替えても要素は変わらない", () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    const out = shuffled(items, seededRandom(1));
    expect([...out].sort((p, q) => p - q)).toEqual(items);
    expect(out).not.toEqual(items);
  });
  it("日本語の合言葉でも決まった値になる", () => {
    expect(hashString("勉強会")).toBe(hashString("勉強会"));
    expect(hashString("勉強会")).not.toBe(hashString("勉強界"));
  });
});

describe("その日の合図の時刻", () => {
  it("合言葉と日付が同じなら同じ時刻（友達とそろう）", () => {
    expect(signalMinutes("abc123", "2026-11-27", W)).toBe(signalMinutes("abc123", "2026-11-27", W));
    // 大文字・全角・前後の空白は同じ合言葉として扱う
    expect(signalMinutes(" ＡＢＣ123 ", "2026-11-27", W)).toBe(signalMinutes("abc123", "2026-11-27", W));
  });
  it("日によって時刻が変わる", () => {
    const set = new Set(Array.from({ length: 30 }, (_, i) => signalMinutes("abc123", addDays("2026-11-01", i), W)));
    expect(set.size).toBeGreaterThan(20);
  });
  it("いつも時間帯の中で、10 分の猶予が終わりまでに収まる", () => {
    for (let i = 0; i < 2000; i++) {
      const m = signalMinutes(`g${i}`, addDays("2026-01-01", i % 365), W);
      expect(m).toBeGreaterThanOrEqual(W.start);
      expect(m + 10).toBeLessThanOrEqual(W.end);
    }
  });
  it("時間帯の端まで使われる（偏りがない）", () => {
    const ms = Array.from({ length: 3000 }, (_, i) => signalMinutes(`g${i}`, "2026-11-27", W));
    expect(Math.min(...ms)).toBeLessThan(W.start + 10);
    expect(Math.max(...ms)).toBeGreaterThan(W.end - 25);
    const morning = ms.filter((m) => m < 15 * 60).length / ms.length;
    expect(morning).toBeGreaterThan(0.4);
    expect(morning).toBeLessThan(0.6);
  });
  it("壊れた時間帯の設定は直してから使う", () => {
    expect(normalizeWindow({ start: 600, end: 600 })).toEqual({ start: 600, end: 630 });
    expect(normalizeWindow({ start: 1430, end: 2000 })).toEqual({ start: 1410, end: 1440 });
    expect(normalizeWindow({ start: Number.NaN, end: -5 })).toEqual({ start: 0, end: 30 });
    const m = signalMinutes("x", "2026-11-27", { start: 600, end: 600 });
    expect(m).toBeGreaterThanOrEqual(600);
    expect(m).toBeLessThanOrEqual(620);
  });
  it("時刻はその日のローカル時刻になる", () => {
    const at = signalAt("abc123", "2026-11-27", W);
    expect(dayKey(at)).toBe("2026-11-27");
    expect(at.getHours() * 60 + at.getMinutes()).toBe(signalMinutes("abc123", "2026-11-27", W));
    expect(atMinutes("2026-11-27", 9 * 60 + 5).toISOString()).toBe("2026-11-27T00:05:00.000Z");
  });
  it("使い始めた日に合図より後で開いたら、開いた時刻を合図にする", () => {
    const signal = atMinutes("2026-11-27", 10 * 60);
    const later = atMinutes("2026-11-27", 13 * 60).getTime();
    expect(effectiveSignalAt(signal, later).getTime()).toBe(later);
    expect(effectiveSignalAt(signal, atMinutes("2026-11-27", 8 * 60).getTime())).toBe(signal);
    expect(effectiveSignalAt(signal, atMinutes("2026-11-26", 23 * 60).getTime())).toBe(signal);
    expect(effectiveSignalAt(signal, undefined)).toBe(signal);
  });
});

describe("その日の 1 問", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `q-${String(i).padStart(3, "0")}`);
  it("合言葉が同じなら同じ問題（並び順を渡しても変わらない）", () => {
    const a = dailyQuestionId("abc", "saa", "2026-11-27", ids);
    expect(dailyQuestionId("abc", "saa", "2026-11-27", [...ids].reverse())).toBe(a);
  });
  it("問題数の日数ぶんは同じ問題が出ない", () => {
    const seen = new Set(
      Array.from({ length: 40 }, (_, i) => dailyQuestionId("abc", "saa", addDays("2026-11-01", i), ids)),
    );
    expect(seen.size).toBe(40);
  });
  it("合言葉が違えば順番も違う", () => {
    const a = Array.from({ length: 10 }, (_, i) => dailyQuestionId("abc", "saa", addDays("2026-11-01", i), ids));
    const b = Array.from({ length: 10 }, (_, i) => dailyQuestionId("xyz", "saa", addDays("2026-11-01", i), ids));
    expect(a).not.toEqual(b);
  });
  it("問題が無ければ知らせる", () => {
    expect(() => dailyQuestionId("abc", "saa", "2026-11-27", [])).toThrow();
  });
});

describe("遅刻の判定", () => {
  const signal = new Date("2026-11-27T05:00:00Z");
  const t = signal.getTime();
  it("10 分ちょうどまでは定刻、過ぎたら遅刻", () => {
    expect(judgeTiming(signal, t + 30_000)).toEqual({ status: "ontime", minutesAfter: 0 });
    expect(judgeTiming(signal, t + ANSWER_WINDOW_MS)).toEqual({ status: "ontime", minutesAfter: 10 });
    expect(judgeTiming(signal, t + ANSWER_WINDOW_MS + 1)).toEqual({ status: "late", minutesAfter: 10 });
    expect(judgeTiming(signal, t + 47 * 60_000 + 5_000)).toEqual({ status: "late", minutesAfter: 47 });
  });
  it("合図より前の時刻は判定しない（合図の前には答えられない）", () => {
    expect(judgeTiming(signal, t - 1)).toBeNull();
    expect(judgeTiming(signal, t - 5_000)).toBeNull();
    expect(judgeTiming(signal, t)).toEqual({ status: "ontime", minutesAfter: 0 });
  });
  it("画面の状態: 待つ → 今だ → 遅刻 → 答えた", () => {
    expect(phaseOf(t - 1, signal, false)).toBe("waiting");
    expect(phaseOf(t, signal, false)).toBe("now");
    expect(phaseOf(t + ANSWER_WINDOW_MS - 1, signal, false)).toBe("now");
    expect(phaseOf(t + ANSWER_WINDOW_MS, signal, false)).toBe("late");
    expect(phaseOf(t - 1, signal, true)).toBe("answered");
  });
  it("複数選択は組がちょうど同じときだけ正解", () => {
    expect(isCorrect([2], [2])).toBe(true);
    expect(isCorrect([0, 3], [3, 0])).toBe(true);
    expect(isCorrect([0, 3], [0])).toBe(false);
    expect(isCorrect([0, 3], [0, 1, 3])).toBe(false);
    expect(isCorrect([1], [])).toBe(false);
  });
});
