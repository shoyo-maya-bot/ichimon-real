// 記録は端末の中（localStorage）だけに置く。読めない・書けない環境ではメモリで動かす
import { addDays, type DayKey, dayKey, isDayKey } from "./day";
import { DEFAULT_WINDOW, normalizeWindow } from "./schedule";
import { cleanGroup, cleanNickname, DEVICE_ID_RE } from "./share";
import type { AnswerRecord, DayLock, FriendResult, Settings } from "./types";

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryKeyValue(initial: Record<string, string> = {}): KeyValue {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

/** localStorage が使えるならそれ、だめならメモリ */
export function browserKeyValue(): { kv: KeyValue; persistent: boolean } {
  try {
    const ls = globalThis.localStorage;
    const probe = "ichimon.probe";
    ls.setItem(probe, "1");
    ls.removeItem(probe);
    return { kv: ls, persistent: true };
  } catch {
    return { kv: memoryKeyValue(), persistent: false };
  }
}

export const KEYS = {
  settings: "ichimon.settings.v1",
  records: "ichimon.records.v1",
  friends: "ichimon.friends.v1",
  /** その日の合図と 1 問の固定（DayLock） */
  shown: "ichimon.shown.v1",
} as const;

/** 壊れていたデータを退避するキー */
export const brokenKey = (key: string) => `${key}.broken`;

/** 使い始めた日として受け付けるいちばん古い日（今日からさかのぼる日数） */
export const MAX_HISTORY_DAYS = 3650;

const ID_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";

function randomCode(length: number, random: () => number): string {
  let s = "";
  for (let i = 0; i < length; i++) s += ID_CHARS[Math.floor(random() * ID_CHARS.length)];
  return s;
}

export function randomGroupCode(random: () => number = Math.random): string {
  return randomCode(6, random);
}

export function randomDeviceId(random: () => number = Math.random): string {
  return randomCode(10, random);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
/** 選んだ番号（0〜5、最大 6 個）。共有リンクの検査（share.ts）とそろえる */
const isIntArray = (v: unknown) => Array.isArray(v) && v.length <= 6 && v.every((n) => isInt(n, 0, 5));
const ID_RE = /^[a-z0-9-]{1,40}$/;
const TAG_RE = /^[a-z0-9]{1,8}$/;

export function isAnswerRecord(v: unknown): v is AnswerRecord {
  return (
    isObj(v) &&
    (v.kind === "daily" || v.kind === "extra") &&
    isDayKey(v.day) &&
    typeof v.cert === "string" &&
    ID_RE.test(v.cert) &&
    typeof v.qid === "string" &&
    ID_RE.test(v.qid) &&
    typeof v.domain === "string" &&
    ID_RE.test(v.domain) &&
    isIntArray(v.chosen) &&
    typeof v.correct === "boolean" &&
    (v.status === "ontime" || v.status === "late") &&
    isInt(v.minutesAfter, 0, 1440) &&
    isInt(v.seconds, 0, 86_400) &&
    isInt(v.answeredAt, 0, Number.MAX_SAFE_INTEGER) &&
    (v.tag === undefined || (typeof v.tag === "string" && TAG_RE.test(v.tag)))
  );
}

export function isFriendResult(v: unknown): v is FriendResult {
  return (
    isObj(v) &&
    typeof v.nickname === "string" &&
    v.nickname.length <= 40 &&
    (v.from === undefined || (typeof v.from === "string" && DEVICE_ID_RE.test(v.from))) &&
    typeof v.cert === "string" &&
    ID_RE.test(v.cert) &&
    isDayKey(v.day) &&
    typeof v.qid === "string" &&
    ID_RE.test(v.qid) &&
    isIntArray(v.chosen) &&
    typeof v.correct === "boolean" &&
    (v.status === "ontime" || v.status === "late") &&
    isInt(v.minutesAfter, 0, 1440) &&
    isInt(v.seconds, 0, 86_400) &&
    isInt(v.streak, 0, 100_000) &&
    isInt(v.receivedAt, 0, Number.MAX_SAFE_INTEGER)
  );
}

/** 保存・読み込みした友達の結果を、画面に出してよい形にそろえる（名前の見えない文字を除く） */
export function cleanFriend(f: FriendResult): FriendResult {
  return { ...f, nickname: cleanNickname(f.nickname) || "名なし", from: f.from ?? "" };
}

export function defaultSettings(now: number, cert: string, random: () => number = Math.random): Settings {
  return {
    cert,
    nickname: "",
    group: randomGroupCode(random),
    windowStart: DEFAULT_WINDOW.start,
    windowEnd: DEFAULT_WINDOW.end,
    installedAt: now,
    firstDay: dayKey(new Date(now)),
    deviceId: randomDeviceId(random),
    sound: true,
    vibrate: true,
  };
}

/**
 * 保存されていた設定を検査し、足りない・壊れた項目は既定値で埋める。
 * 使い始めた時刻・日は、未来なら今に、古すぎれば MAX_HISTORY_DAYS 日前に切り詰める。
 */
export function cleanSettings(v: unknown, fallback: Settings, now: number): Settings {
  if (!isObj(v)) return fallback;
  const w = normalizeWindow({
    start: typeof v.windowStart === "number" ? v.windowStart : fallback.windowStart,
    end: typeof v.windowEnd === "number" ? v.windowEnd : fallback.windowEnd,
  });
  const group = cleanGroup(v.group);
  const today = dayKey(new Date(now));
  const oldest = addDays(today, -MAX_HISTORY_DAYS);
  const oldestAt = now - MAX_HISTORY_DAYS * 86_400_000;
  const installedAt = isInt(v.installedAt, 0, Number.MAX_SAFE_INTEGER)
    ? Math.min(now, Math.max(oldestAt, v.installedAt as number))
    : Math.min(now, fallback.installedAt);
  let firstDay: DayKey = isDayKey(v.firstDay) ? v.firstDay : fallback.firstDay;
  if (firstDay > today) firstDay = today;
  if (firstDay < oldest) firstDay = oldest;
  return {
    cert: typeof v.cert === "string" && ID_RE.test(v.cert) ? v.cert : fallback.cert,
    nickname: cleanNickname(v.nickname),
    group: group || fallback.group,
    windowStart: w.start,
    windowEnd: w.end,
    installedAt,
    firstDay,
    deviceId: typeof v.deviceId === "string" && /^[a-z0-9]{8,16}$/.test(v.deviceId) ? v.deviceId : fallback.deviceId,
    sound: typeof v.sound === "boolean" ? v.sound : fallback.sound,
    vibrate: typeof v.vibrate === "boolean" ? v.vibrate : fallback.vibrate,
  };
}

function isDayLock(v: unknown): v is DayLock {
  return (
    isObj(v) &&
    isDayKey(v.day) &&
    isInt(v.signalAt, 0, Number.MAX_SAFE_INTEGER) &&
    (v.cert === undefined || (typeof v.cert === "string" && ID_RE.test(v.cert))) &&
    (v.qid === undefined || (typeof v.qid === "string" && ID_RE.test(v.qid))) &&
    (v.tag === undefined || (typeof v.tag === "string" && TAG_RE.test(v.tag))) &&
    (v.shownAt === undefined || isInt(v.shownAt, 0, Number.MAX_SAFE_INTEGER))
  );
}

/** 読んだ結果。broken = 文字はあるのに読めなかった・形が違った（元の文字は退避済み） */
interface ReadResult {
  value: unknown;
  missing: boolean;
  broken: boolean;
}

export class Repo {
  /** 読み込みで見つかった問題（画面で知らせる） */
  readonly problems: string[] = [];

  constructor(private readonly kv: KeyValue) {}

  private read(key: string): ReadResult {
    let text: string | null;
    try {
      text = this.kv.getItem(key);
    } catch {
      return { value: undefined, missing: true, broken: false };
    }
    if (text === null) return { value: undefined, missing: true, broken: false };
    try {
      return { value: JSON.parse(text), missing: false, broken: false };
    } catch {
      this.backup(key, text);
      return { value: undefined, missing: false, broken: true };
    }
  }

  /** 壊れていたデータを別のキーに残す（上書きで失わないように） */
  private backup(key: string, text: string): void {
    try {
      this.kv.setItem(brokenKey(key), text);
    } catch {
      // 退避もできなければあきらめる
    }
  }

  private write(key: string, value: unknown): boolean {
    try {
      this.kv.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  loadSettings(fallback: Settings, now: number): { settings: Settings; isNew: boolean } {
    const r = this.read(KEYS.settings);
    if (!r.missing && !r.broken && !isObj(r.value)) {
      this.backup(KEYS.settings, JSON.stringify(r.value));
      r.broken = true;
    }
    if (r.broken) this.problems.push("設定が読めなかったので初期値に戻しました（元のデータは退避しました）");
    return { settings: cleanSettings(r.value, fallback, now), isNew: r.missing || r.broken };
  }
  saveSettings(s: Settings): boolean {
    return this.write(KEYS.settings, s);
  }

  private loadList<T>(key: string, check: (v: unknown) => v is T, label: string): T[] {
    const r = this.read(key);
    if (r.missing) return [];
    if (r.broken || !Array.isArray(r.value)) {
      if (!r.broken) this.backup(key, JSON.stringify(r.value));
      this.problems.push(`${label}が読めませんでした（元のデータは退避しました）`);
      return [];
    }
    const ok = r.value.filter(check);
    if (ok.length < r.value.length) {
      this.backup(key, JSON.stringify(r.value));
      this.problems.push(
        `${label}のうち ${r.value.length - ok.length} 件が読めませんでした（元のデータは退避しました）`,
      );
    }
    return ok;
  }

  loadRecords(): AnswerRecord[] {
    return this.loadList(KEYS.records, isAnswerRecord, "記録");
  }
  saveRecords(rs: readonly AnswerRecord[]): boolean {
    return this.write(KEYS.records, rs);
  }

  loadFriends(): FriendResult[] {
    return this.loadList(KEYS.friends, isFriendResult, "友達の結果").map(cleanFriend);
  }
  saveFriends(fs: readonly FriendResult[]): boolean {
    return this.write(KEYS.friends, fs);
  }

  /** その日の合図と 1 問の固定。日付が違えば undefined */
  loadLock(day: DayKey): DayLock | undefined {
    const r = this.read(KEYS.shown);
    return isDayLock(r.value) && r.value.day === day ? r.value : undefined;
  }
  saveLock(lock: DayLock): boolean {
    return this.write(KEYS.shown, lock);
  }

  clearAll(): void {
    for (const k of Object.values(KEYS)) {
      try {
        this.kv.removeItem(k);
      } catch {
        // 消せなくても続ける
      }
    }
  }
}

export interface Backup {
  app: "ichimon-real";
  version: 1;
  exportedAt: number;
  settings: Settings;
  records: AnswerRecord[];
  friends: FriendResult[];
}

export function makeBackup(s: Settings, records: AnswerRecord[], friends: FriendResult[], now: number): Backup {
  return { app: "ichimon-real", version: 1, exportedAt: now, settings: s, records, friends };
}

/** 書き出した JSON を読み込む。形の合わない記録は捨てる。全体が違う形なら undefined */
export function readBackup(text: string, fallback: Settings, now: number): Omit<Backup, "exportedAt"> | undefined {
  if (text.length > 5_000_000) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObj(v) || v.app !== "ichimon-real" || v.version !== 1) return undefined;
  return {
    app: "ichimon-real",
    version: 1,
    settings: cleanSettings(v.settings, fallback, now),
    records: Array.isArray(v.records) ? v.records.filter(isAnswerRecord) : [],
    friends: Array.isArray(v.friends) ? v.friends.filter(isFriendResult).map(cleanFriend) : [],
  };
}

/** 読み込む前の確認文 */
export function describeImport(b: Omit<Backup, "exportedAt">, current: { records: number; friends: number }): string {
  return `いまの記録 ${current.records} 件・友達の結果 ${current.friends} 件を、読み込む記録 ${b.records.length} 件・友達の結果 ${b.friends.length} 件で置き換えます。設定も置き換わります。よろしいですか。`;
}
