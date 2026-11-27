// その日の「合図の時刻」と「その日の 1 問」の決め方、遅刻の判定
import { atMinutes, type DayKey, dayKey, dayNumber } from "./day";
import { hashString, seededRandom, shuffled } from "./rng";

/** 合図から何分以内なら「定刻」か */
export const ANSWER_WINDOW_MIN = 10;
export const ANSWER_WINDOW_MS = ANSWER_WINDOW_MIN * 60_000;

/** 合図が来る時間帯（その日の 0:00 からの分）。end は含まない */
export interface SignalWindow {
  start: number;
  end: number;
}

export const DEFAULT_WINDOW: SignalWindow = { start: 9 * 60, end: 21 * 60 };

/** 壊れた設定でも動くように、時間帯を 0:00〜24:00 の中で最低 30 分の幅に直す */
export function normalizeWindow(w: SignalWindow): SignalWindow {
  const clamp = (n: number) => Math.min(24 * 60, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));
  let start = clamp(w.start);
  let end = clamp(w.end);
  if (end - start < 30) {
    if (start > 24 * 60 - 30) start = 24 * 60 - 30;
    end = start + 30;
  }
  return { start, end };
}

export function normalizeGroup(code: string): string {
  return code.normalize("NFKC").trim().toLowerCase();
}

/**
 * 合図の時刻（その日の 0:00 からの分）。
 * 合言葉・日付・時間帯が同じなら、どの端末でも同じ分になる。
 * 合図のあと 10 分の猶予が時間帯の中に収まるように、終わりの 10 分前までから選ぶ。
 */
export function signalMinutes(group: string, day: DayKey, window: SignalWindow): number {
  const w = normalizeWindow(window);
  const latest = w.end - ANSWER_WINDOW_MIN; // この分まで（含む）
  const span = Math.max(1, latest - w.start + 1);
  const random = seededRandom(hashString(`signal|${normalizeGroup(group)}|${day}`));
  return w.start + Math.floor(random() * span);
}

export function signalAt(group: string, day: DayKey, window: SignalWindow): Date {
  return atMinutes(day, signalMinutes(group, day, window));
}

/**
 * 実際に使う合図の時刻。使い始めた日に、合図より後でアプリを開いたときは
 * 「開いた時刻」を合図にする（初日から遅刻にしないため）。
 */
export function effectiveSignalAt(signal: Date, installedAt: number | undefined): Date {
  if (installedAt === undefined) return signal;
  const installed = new Date(installedAt);
  if (dayKey(installed) === dayKey(signal) && installed.getTime() > signal.getTime()) return installed;
  return signal;
}

/**
 * その日の 1 問。合言葉と資格ごとに全問を決まった順に並べ、日付で順番に進む。
 * 同じ合言葉なら友達とも同じ問題になり、問題数の日数ぶんは同じ問題が出ない。
 */
export function dailyQuestionId(group: string, certId: string, day: DayKey, questionIds: readonly string[]): string {
  if (questionIds.length === 0) throw new Error("問題がありません");
  const sorted = [...questionIds].sort();
  const order = shuffled(sorted, seededRandom(hashString(`order|${normalizeGroup(group)}|${certId}`)));
  const n = order.length;
  const i = ((dayNumber(day) % n) + n) % n;
  return order[i] as string;
}

export type Phase = "waiting" | "now" | "late" | "answered";

/** 今日の画面の状態 */
export function phaseOf(now: number, signal: Date, answered: boolean): Phase {
  if (answered) return "answered";
  const t = signal.getTime();
  if (now < t) return "waiting";
  if (now < t + ANSWER_WINDOW_MS) return "now";
  return "late";
}

export type Timing = { status: "ontime" | "late"; minutesAfter: number };

/**
 * 答えた時刻から「定刻」「遅刻」を決める。minutesAfter は合図から何分後か（切り捨て）。
 * 合図より前の時刻は判定しない（null）。合図の前に答えることはできない。
 */
export function judgeTiming(signal: Date, answeredAt: number): Timing | null {
  const diff = answeredAt - signal.getTime();
  if (diff < 0) return null;
  const minutesAfter = Math.floor(diff / 60_000);
  return { status: diff <= ANSWER_WINDOW_MS ? "ontime" : "late", minutesAfter };
}

/** 合言葉の目印（合言葉そのものは出さずに、同じ合言葉かどうかだけ分かる値） */
export function groupTag(group: string): string {
  return hashString(`tag|${normalizeGroup(group)}`).toString(36);
}

/** 選んだ番号の組が正解の組とちょうど同じか（複数選択の問題も同じ規則） */
export function isCorrect(answer: readonly number[], chosen: readonly number[]): boolean {
  const a = new Set(answer);
  const c = new Set(chosen);
  if (a.size !== c.size) return false;
  for (const n of c) if (!a.has(n)) return false;
  return true;
}
