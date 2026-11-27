// 記録の集計：出席（定刻・遅刻・欠席）、連続日数、正答率、苦手分野、「苦手からもう 1 問」の選び方
import { addDays, type DayKey, dayNumber } from "./day";
import type { AnswerRecord, FriendResult, Question } from "./types";

export type Attendance = "ontime" | "late" | "absent" | "today";

/** その日の 1 問の記録を日付ごとに 1 つにまとめる（同じ日に 2 つあれば先に答えたほう） */
export function dailyByDay(records: readonly AnswerRecord[]): Map<DayKey, AnswerRecord> {
  const map = new Map<DayKey, AnswerRecord>();
  for (const r of records) {
    if (r.kind !== "daily") continue;
    const prev = map.get(r.day);
    if (!prev || r.answeredAt < prev.answeredAt) map.set(r.day, r);
  }
  return map;
}

/**
 * firstDay から today までの出席。今日まだ答えていなければ "today"（まだ欠席ではない）。
 * 古い順に並ぶ。
 */
export function attendance(
  records: readonly AnswerRecord[],
  firstDay: DayKey,
  today: DayKey,
): { day: DayKey; mark: Attendance }[] {
  const byDay = dailyByDay(records);
  const out: { day: DayKey; mark: Attendance }[] = [];
  const days = dayNumber(today) - dayNumber(firstDay);
  for (let i = 0; i <= days; i++) {
    const day = addDays(firstDay, i);
    const r = byDay.get(day);
    if (r) out.push({ day, mark: r.status });
    else out.push({ day, mark: day === today ? "today" : "absent" });
  }
  return out;
}

/**
 * 連続日数。遅刻でも答えた日は続く、欠席で切れる。
 * 今日まだ答えていなくても、昨日まで続いていれば切れていない（今日はまだ終わっていない）。
 */
export function streaks(records: readonly AnswerRecord[], today: DayKey): { current: number; best: number } {
  const days = new Set(dailyByDay(records).keys());
  let current = 0;
  let cursor = days.has(today) ? today : addDays(today, -1);
  while (days.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }
  let best = 0;
  let run = 0;
  let prev: number | undefined;
  for (const n of [...days].map(dayNumber).sort((a, b) => a - b)) {
    run = prev !== undefined && n === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = n;
  }
  return { current, best: Math.max(best, current) };
}

export interface Summary {
  answered: number;
  correct: number;
  /** 正答率（0〜1）。まだ 1 問もなければ null */
  accuracy: number | null;
  daily: number;
  ontime: number;
  /** その日の 1 問のうち定刻に答えた割合 */
  ontimeRate: number | null;
}

export function summarize(records: readonly AnswerRecord[], cert?: string): Summary {
  const rs = cert ? records.filter((r) => r.cert === cert) : records;
  const daily = [...dailyByDay(rs).values()];
  const correct = rs.filter((r) => r.correct).length;
  const ontime = daily.filter((r) => r.status === "ontime").length;
  return {
    answered: rs.length,
    correct,
    accuracy: rs.length ? correct / rs.length : null,
    daily: daily.length,
    ontime,
    ontimeRate: daily.length ? ontime / daily.length : null,
  };
}

export interface DomainStat {
  id: string;
  name: string;
  total: number;
  correct: number;
  /** そのままの正答率。0 問なら null */
  rate: number | null;
  /** 少ない回答数で極端にならないよう、正解 1・不正解 1 を足した見込みの正答率 */
  score: number;
  weak: boolean;
}

/** 苦手と見なす最低の回答数 */
export const WEAK_MIN_ANSWERS = 3;

/**
 * 分野ごとの集計。苦手 = 回答が WEAK_MIN_ANSWERS 以上あり、見込みの正答率が全体より低く、
 * かつ 7 割未満の分野。苦手なものから順に並ぶ（回答 0 の分野は最後）。
 */
export function domainStats(
  records: readonly AnswerRecord[],
  cert: string,
  domains: readonly { id: string; name: string }[],
): DomainStat[] {
  const rs = records.filter((r) => r.cert === cert);
  const overall = (rs.filter((r) => r.correct).length + 1) / (rs.length + 2);
  const stats = domains.map((d) => {
    const mine = rs.filter((r) => r.domain === d.id);
    const correct = mine.filter((r) => r.correct).length;
    const score = (correct + 1) / (mine.length + 2);
    return {
      id: d.id,
      name: d.name,
      total: mine.length,
      correct,
      rate: mine.length ? correct / mine.length : null,
      score,
      weak: mine.length >= WEAK_MIN_ANSWERS && score < overall && score < 0.7,
    };
  });
  return stats.sort((a, b) => {
    if ((a.total === 0) !== (b.total === 0)) return a.total === 0 ? 1 : -1;
    return a.score - b.score || a.id.localeCompare(b.id);
  });
}

/**
 * 「苦手からもう 1 問」。分野を (1 − 見込みの正答率) の重みで選び、
 * その分野で最近 30 回に出していない問題から選ぶ。exclude（今日の 1 問など）は出さない。
 */
export function pickExtraQuestion(
  questions: readonly Question[],
  records: readonly AnswerRecord[],
  cert: string,
  domains: readonly { id: string; name: string }[],
  random: () => number,
  exclude: ReadonlySet<string> = new Set(),
): Question | undefined {
  const pool = questions.filter((q) => !exclude.has(q.id));
  if (pool.length === 0) return undefined;
  const recent = new Set(
    records
      .filter((r) => r.cert === cert)
      .sort((a, b) => b.answeredAt - a.answeredAt)
      .slice(0, 30)
      .map((r) => r.qid),
  );
  const stats = domainStats(records, cert, domains).filter((s) => pool.some((q) => q.domain === s.id));
  let domain: string | undefined;
  if (stats.length > 0) {
    const weights = stats.map((s) => 1 - s.score + 0.05);
    const sum = weights.reduce((a, b) => a + b, 0);
    let x = random() * sum;
    for (let i = 0; i < stats.length; i++) {
      x -= weights[i] as number;
      if (x < 0) {
        domain = stats[i]?.id;
        break;
      }
    }
    domain ??= stats.at(-1)?.id;
  }
  const inDomain = pool.filter((q) => q.domain === domain);
  // 最近出していないことを優先し、その分野に残っていなければほかの分野から
  const candidates = [inDomain.filter((q) => !recent.has(q.id)), pool.filter((q) => !recent.has(q.id)), inDomain, pool];
  const list = candidates.find((c) => c.length > 0) ?? pool;
  return list[Math.floor(random() * list.length)];
}

/**
 * 友達の結果をぼかすか。今日（とそれより先の日付）の結果は、自分が今日の 1 問に答えるまで見せない。
 * 過ぎた日の結果は見せる。
 */
export function isFriendHidden(friend: Pick<FriendResult, "day">, today: DayKey, answeredToday: boolean): boolean {
  if (answeredToday) return false;
  return dayNumber(friend.day) >= dayNumber(today);
}
