import { describe, expect, it } from "vitest";
import { seededRandom } from "../src/lib/rng";
import {
  attendance,
  dailyByDay,
  domainStats,
  isFriendHidden,
  pickExtraQuestion,
  streaks,
  summarize,
} from "../src/lib/stats";
import type { AnswerRecord, Question } from "../src/lib/types";

let clock = 1_000;
function rec(day: string, over: Partial<AnswerRecord> = {}): AnswerRecord {
  clock += 1_000;
  return {
    kind: "daily",
    day,
    cert: "saa",
    qid: `saa-${clock}`,
    domain: "d1",
    chosen: [0],
    correct: true,
    status: "ontime",
    minutesAfter: 2,
    seconds: 40,
    answeredAt: clock,
    ...over,
  };
}

const DOMAINS = [
  { id: "d1", name: "セキュリティ" },
  { id: "d2", name: "弾力性" },
  { id: "d3", name: "性能" },
  { id: "d4", name: "コスト" },
];

describe("出席と連続日数", () => {
  const rs = [
    rec("2026-11-20"),
    rec("2026-11-21", { status: "late", minutesAfter: 35 }),
    // 22 日は欠席
    rec("2026-11-23"),
    rec("2026-11-24"),
    rec("2026-11-25", { status: "late", minutesAfter: 12 }),
    rec("2026-11-26"),
    rec("2026-11-26", { kind: "extra" }),
  ];

  it("答えなかった日は欠席、今日まだなら today", () => {
    const marks = attendance(rs, "2026-11-19", "2026-11-27").map((a) => a.mark);
    expect(marks).toEqual(["absent", "ontime", "late", "absent", "ontime", "ontime", "late", "ontime", "today"]);
  });
  it("遅刻でも続き、欠席で切れる。今日まだでも昨日まで続いていれば切れない", () => {
    expect(streaks(rs, "2026-11-27")).toEqual({ current: 4, best: 4 });
    expect(streaks([...rs, rec("2026-11-27")], "2026-11-27")).toEqual({ current: 5, best: 5 });
  });
  it("昨日も答えていなければ 0", () => {
    expect(streaks(rs, "2026-11-28").current).toBe(0);
    expect(streaks(rs, "2026-11-28").best).toBe(4);
  });
  it("おかわりの問題は連続日数に数えない", () => {
    expect(streaks([rec("2026-11-26", { kind: "extra" })], "2026-11-27").current).toBe(0);
  });
  it("同じ日に 2 つあれば先に答えたほうを使う", () => {
    const first = rec("2026-11-10", { status: "ontime" });
    const second = rec("2026-11-10", { status: "late" });
    expect(dailyByDay([second, first]).get("2026-11-10")).toBe(first);
  });
  it("記録が無い", () => {
    expect(streaks([], "2026-11-27")).toEqual({ current: 0, best: 0 });
    expect(summarize([]).accuracy).toBeNull();
  });
  it("正答率と定刻率", () => {
    const s = summarize([...rs, rec("2026-11-27", { correct: false })]);
    expect(s.answered).toBe(8);
    expect(s.correct).toBe(7);
    expect(s.daily).toBe(7);
    expect(s.ontime).toBe(5);
    expect(s.ontimeRate).toBeCloseTo(5 / 7);
  });
});

describe("苦手分野", () => {
  const many = (domain: string, correct: number, wrong: number) => [
    ...Array.from({ length: correct }, () => rec("2026-11-01", { domain, correct: true, kind: "extra" })),
    ...Array.from({ length: wrong }, () => rec("2026-11-01", { domain, correct: false, kind: "extra" })),
  ];

  it("正答率の低い分野から並び、回答 0 の分野は最後", () => {
    const rs = [...many("d1", 8, 2), ...many("d2", 1, 4), ...many("d3", 3, 3)];
    const stats = domainStats(rs, "saa", DOMAINS);
    expect(stats.map((s) => s.id)).toEqual(["d2", "d3", "d1", "d4"]);
    expect(stats[0]).toMatchObject({ total: 5, correct: 1, rate: 0.2, weak: true });
    expect(stats.find((s) => s.id === "d1")?.weak).toBe(false);
    expect(stats.find((s) => s.id === "d4")).toMatchObject({ total: 0, rate: null, weak: false });
  });
  it("回答が少ないうちは苦手と決めつけない", () => {
    const stats = domainStats([...many("d1", 5, 0), ...many("d2", 0, 2)], "saa", DOMAINS);
    expect(stats.find((s) => s.id === "d2")?.weak).toBe(false);
  });
  it("全体が高くても 7 割以上なら苦手にしない", () => {
    const stats = domainStats([...many("d1", 20, 0), ...many("d2", 8, 2)], "saa", DOMAINS);
    expect(stats.find((s) => s.id === "d2")?.weak).toBe(false);
  });
  it("ほかの資格の記録は混ぜない", () => {
    const stats = domainStats([...many("d1", 0, 5).map((r) => ({ ...r, cert: "ap" }))], "saa", DOMAINS);
    expect(stats.every((s) => s.total === 0)).toBe(true);
  });
});

describe("苦手からもう 1 問", () => {
  const questions: Question[] = DOMAINS.flatMap((d) =>
    Array.from({ length: 10 }, (_, i) => ({
      id: `${d.id}-${i}`,
      domain: d.id,
      q: "問題",
      choices: ["a", "b", "c", "d"],
      answer: [0],
      exp: "",
    })),
  );
  it("苦手な分野から多く出る", () => {
    const rs = [
      ...Array.from({ length: 10 }, () => rec("2026-11-01", { domain: "d1", correct: false })),
      ...Array.from({ length: 10 }, () => rec("2026-11-01", { domain: "d2", correct: true })),
      ...Array.from({ length: 10 }, () => rec("2026-11-01", { domain: "d3", correct: true })),
      ...Array.from({ length: 10 }, () => rec("2026-11-01", { domain: "d4", correct: true })),
    ];
    const random = seededRandom(42);
    const counts = new Map<string, number>();
    for (let i = 0; i < 1000; i++) {
      const q = pickExtraQuestion(questions, rs, "saa", DOMAINS, random);
      counts.set(q?.domain ?? "", (counts.get(q?.domain ?? "") ?? 0) + 1);
    }
    expect(counts.get("d1") ?? 0).toBeGreaterThan(500);
    expect(counts.get("d2") ?? 0).toBeGreaterThan(0);
  });
  it("最近出した問題と、今日の 1 問は出さない", () => {
    const rs = Array.from({ length: 9 }, (_, i) => rec("2026-11-01", { domain: "d1", qid: `d1-${i}`, correct: false }));
    const random = seededRandom(7);
    for (let i = 0; i < 200; i++) {
      const q = pickExtraQuestion(questions, rs, "saa", DOMAINS, random, new Set(["d1-9"]));
      expect(q).toBeDefined();
      expect(rs.some((r) => r.qid === q?.id)).toBe(false);
      expect(q?.id).not.toBe("d1-9");
    }
  });
  it("問題が無ければ undefined", () => {
    expect(pickExtraQuestion([], [], "saa", DOMAINS, Math.random)).toBeUndefined();
  });
});

describe("友達の結果のぼかし", () => {
  it("今日の結果は自分が答えるまでぼかす", () => {
    expect(isFriendHidden({ day: "2026-11-27" }, "2026-11-27", false)).toBe(true);
    expect(isFriendHidden({ day: "2026-11-27" }, "2026-11-27", true)).toBe(false);
  });
  it("時差で先の日付になっている結果もぼかす", () => {
    expect(isFriendHidden({ day: "2026-11-28" }, "2026-11-27", false)).toBe(true);
  });
  it("過ぎた日の結果は見せる", () => {
    expect(isFriendHidden({ day: "2026-11-26" }, "2026-11-27", false)).toBe(false);
  });
});
