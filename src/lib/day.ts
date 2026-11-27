// 「その日」は端末の時刻（ローカル時刻）で区切る。日付は "YYYY-MM-DD" の文字列で持つ

export type DayKey = string;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dayKey(date: Date): DayKey {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isDayKey(value: unknown): value is DayKey {
  if (typeof value !== "string") return false;
  const m = DAY_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function parts(key: DayKey): [number, number, number] {
  const m = DAY_RE.exec(key);
  if (!m) throw new Error(`日付の形式が違います: ${key}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** 1970-01-01 から数えた日数（時差や夏時間の影響を受けない） */
export function dayNumber(key: DayKey): number {
  const [y, m, d] = parts(key);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function addDays(key: DayKey, days: number): DayKey {
  const [y, m, d] = parts(key);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** その日の 0:00 から minutes 分後のローカル時刻 */
export function atMinutes(key: DayKey, minutes: number): Date {
  const [y, m, d] = parts(key);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60, 0, 0);
}

/** 次の日の 0:00（ローカル時刻） */
export function startOfNextDay(key: DayKey): Date {
  const [y, m, d] = parts(key);
  return new Date(y, m - 1, d + 1, 0, 0, 0, 0);
}

export function formatClock(date: Date): string {
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** 合図から何分後か（60 分以上は「1時間5分」） */
export function formatAfter(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m}分`;
  return m % 60 === 0 ? `${Math.floor(m / 60)}時間` : `${Math.floor(m / 60)}時間${m % 60}分`;
}

export function formatMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

export function formatDayJa(key: DayKey): string {
  const [y, m, d] = parts(key);
  const w = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日（${w}）`;
}
