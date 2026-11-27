// 夏時間のある地域（アメリカ東部）でのテスト。日付の区切り・合図の時刻・連続日数・App の動き
import { describe, expect, it } from "vitest";
import { addDays, atMinutes, dayKey, dayNumber } from "../src/lib/day";
import { judgeTiming, phaseOf, signalAt, signalMinutes } from "../src/lib/schedule";
import { attendance, streaks } from "../src/lib/stats";
import type { AnswerRecord } from "../src/lib/types";
import { makeApp, presetSettings } from "./helpers";

// このファイルだけ時刻をアメリカ東部にする（ほかのテストは日本時間）
process.env.TZ = "America/New_York";

const ALL_DAY = { start: 0, end: 24 * 60 };
const SPRING = "2026-03-08"; // 2:00 → 3:00（23 時間の日）
const FALL = "2026-11-01"; // 2:00 → 1:00（25 時間の日）

describe("夏時間の切り替わる日", () => {
  it("時刻がアメリカ東部になっている", () => {
    expect(new Date(Date.UTC(2026, 6, 1, 12)).getTimezoneOffset()).toBe(240);
    expect(new Date(Date.UTC(2026, 0, 1, 12)).getTimezoneOffset()).toBe(300);
  });

  it("日付の足し算・日数は夏時間の影響を受けない", () => {
    expect(addDays(SPRING, 1)).toBe("2026-03-09");
    expect(addDays(FALL, -1)).toBe("2026-10-31");
    expect(dayNumber("2026-03-09") - dayNumber(SPRING)).toBe(1);
    expect(dayNumber("2026-11-02") - dayNumber(FALL)).toBe(1);
  });

  it("合図の時刻は、どの合言葉でもその日の中に収まる", () => {
    for (const day of [SPRING, FALL]) {
      for (let i = 0; i < 500; i++) {
        const at = signalAt(`g${i}`, day, ALL_DAY);
        expect(dayKey(at)).toBe(day);
      }
    }
  });

  it("存在しない時刻（春の 2:30）は 1 時間先にずれるが、日付は変わらない", () => {
    const at = atMinutes(SPRING, 2 * 60 + 30);
    expect(dayKey(at)).toBe(SPRING);
    expect(at.getHours()).toBe(3);
  });

  it("10 分の猶予と遅刻の判定は実際の経過時間で数える", () => {
    const signal = atMinutes(FALL, 60 + 55); // 1:55（1 回目）
    const t = signal.getTime();
    expect(judgeTiming(signal, t + 10 * 60_000)?.status).toBe("ontime");
    expect(judgeTiming(signal, t + 10 * 60_000 + 1)?.status).toBe("late");
    expect(phaseOf(t + 9 * 60_000, signal, false)).toBe("now");
  });

  it("切り替わる日をはさんでも、連続日数と出席は正しい", () => {
    const rec = (day: string): AnswerRecord => ({
      kind: "daily",
      day,
      cert: "saa",
      qid: "saa-001",
      domain: "d1",
      chosen: [0],
      correct: true,
      status: "ontime",
      minutesAfter: 1,
      seconds: 10,
      answeredAt: atMinutes(day, 600).getTime(),
    });
    const rs = ["2026-03-07", SPRING, "2026-03-09"].map(rec);
    expect(streaks(rs, "2026-03-09")).toEqual({ current: 3, best: 3 });
    expect(attendance(rs, "2026-03-07", "2026-03-10").map((a) => a.mark)).toEqual([
      "ontime",
      "ontime",
      "ontime",
      "today",
    ]);
  });

  it("App: 切り替わる日に答えて、次の日は待つ状態に戻る", async () => {
    const window = { start: 0, end: 6 * 60 };
    const signal = signalAt("g1", SPRING, window).getTime();
    const clock = { t: signal + 60_000 };
    const { app } = await makeApp({
      clock,
      settings: presetSettings({ windowStart: window.start, windowEnd: window.end, installedAt: Date.UTC(2026, 1, 1) }),
    });
    expect(app.today()).toBe(SPRING);
    expect(app.phase()).toBe("now");
    const q = app.todayQuestion();
    const rec = app.answerToday([0], { day: SPRING, qid: q?.id ?? "" });
    expect(rec?.status).toBe("ontime");
    expect(signalMinutes("g1", SPRING, window)).toBeLessThan(window.end);
    clock.t = atMinutes("2026-03-09", 0).getTime() + 1;
    expect(app.today()).toBe("2026-03-09");
    expect(app.todayRecord()).toBeUndefined();
    expect(app.streak().current).toBe(1);
  });
});
