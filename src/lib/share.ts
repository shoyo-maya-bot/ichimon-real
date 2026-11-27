// 友達との共有。サーバーを使わず、結果や招待をリンクの # 以降に入れて渡す。
// # 以降はブラウザからサーバーへ送られないので、GitHub Pages にも中身は届かない。
import { type DayKey, isDayKey } from "./day";
import { isCorrect, normalizeWindow, type SignalWindow } from "./schedule";
import type { FriendResult, Question } from "./types";

/** 結果リンクの版。1 = 最初の形（端末 ID・合言葉の目印なし）、2 = いまの形 */
const RESULT_VERSION = 2;
const INVITE_VERSION = 1;
export const NICKNAME_MAX = 12;
export const GROUP_MAX = 24;

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(code: string): string | undefined {
  if (!/^[A-Za-z0-9_-]{1,2000}$/.test(code)) return undefined;
  try {
    const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** 制御文字・書式文字（ゼロ幅・文字の向きを変える記号など）・行区切りを取り除く */
export function stripInvisible(text: string): string {
  return text.normalize("NFKC").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");
}

/** 画面に出す名前として安全な形にする（見えない文字を除き、長さを切る） */
export function cleanNickname(name: unknown): string {
  if (typeof name !== "string") return "";
  return [...stripInvisible(name).trim()].slice(0, NICKNAME_MAX).join("");
}

const CERT_RE = /^[a-z0-9-]{1,16}$/;
const QID_RE = /^[a-z0-9-]{1,40}$/;
/** 端末 ID（空 = 古いリンク） */
export const DEVICE_ID_RE = /^[a-z0-9]{0,16}$/;
const TAG_RE = /^[a-z0-9]{0,8}$/;
/** 選んだ番号（0〜5、最大 6 個）。保存データの検査（storage.ts）とそろえる */
const CHOSEN_RE = /^[0-5](\.[0-5]){0,5}$/;
const int = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** リンクで渡す結果。groupTag は「その日の 1 問を決めた合言葉」の目印（空 = 不明） */
export type SharedResult = Omit<FriendResult, "receivedAt"> & { groupTag: string };

export function encodeResult(r: SharedResult): string {
  const row = [
    RESULT_VERSION,
    cleanNickname(r.nickname),
    r.cert,
    r.day,
    r.qid,
    r.chosen.join("."),
    r.correct ? 1 : 0,
    r.status === "ontime" ? "o" : "l",
    r.minutesAfter,
    r.seconds,
    r.streak,
    DEVICE_ID_RE.test(r.from) ? r.from : "",
    TAG_RE.test(r.groupTag) ? r.groupTag : "",
  ];
  return toBase64Url(JSON.stringify(row));
}

/** 結果リンクを読む。版 1（11 項目）と版 2（13 項目）の両方を受け付ける */
export function decodeResult(code: string): SharedResult | undefined {
  const text = fromBase64Url(code);
  if (text === undefined || text.length > 700) return undefined;
  let row: unknown;
  try {
    row = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(row)) return undefined;
  const v1 = row[0] === 1 && row.length === 11;
  const v2 = row[0] === 2 && row.length === 13;
  if (!v1 && !v2) return undefined;
  const [, nickname, cert, day, qid, chosenText, correct, status, minutesAfter, seconds, streak, from, tag] = row;
  if (typeof cert !== "string" || !CERT_RE.test(cert)) return undefined;
  if (!isDayKey(day)) return undefined;
  if (typeof qid !== "string" || !QID_RE.test(qid)) return undefined;
  if (typeof chosenText !== "string" || !CHOSEN_RE.test(chosenText)) return undefined;
  if (correct !== 0 && correct !== 1) return undefined;
  if (status !== "o" && status !== "l") return undefined;
  if (!int(minutesAfter, 0, 24 * 60) || !int(seconds, 0, 24 * 3600) || !int(streak, 0, 100_000)) return undefined;
  if (v2 && (typeof from !== "string" || !DEVICE_ID_RE.test(from))) return undefined;
  if (v2 && (typeof tag !== "string" || !TAG_RE.test(tag))) return undefined;
  const chosen = [...new Set(chosenText.split(".").map(Number))].sort((a, b) => a - b);
  return {
    nickname: cleanNickname(nickname) || "名なし",
    from: v2 ? (from as string) : "",
    cert,
    day: day as DayKey,
    qid,
    chosen,
    correct: correct === 1,
    status: status === "o" ? "ontime" : "late",
    minutesAfter,
    seconds,
    streak,
    groupTag: v2 ? (tag as string) : "",
  };
}

export type Verified = { ok: true; result: Omit<FriendResult, "receivedAt"> } | { ok: false; reason: string };

/**
 * 受け取った結果を、手元の問題で確かめる。
 * - 正誤はリンクの値を信じず、選んだ番号と手元の正解から計算し直す
 * - 合言葉の目印が自分と同じなら、その日の 1 問（expectedQid）と一致するかも確かめる
 */
export function verifyResult(
  r: SharedResult,
  question: Question | undefined,
  ctx: { myGroupTag: string; expectedQid?: string },
): Verified {
  if (!question || question.id !== r.qid) return { ok: false, reason: "この版にない問題の結果です" };
  if (r.chosen.length === 0 || r.chosen.some((n) => n >= question.choices.length)) {
    return { ok: false, reason: "選んだ番号が問題と合いません" };
  }
  if (r.groupTag && r.groupTag === ctx.myGroupTag && ctx.expectedQid !== undefined && ctx.expectedQid !== r.qid) {
    return { ok: false, reason: "同じ合言葉のその日の問題と違う結果です" };
  }
  const { groupTag: _tag, ...rest } = r;
  return { ok: true, result: { ...rest, correct: isCorrect(question.answer, r.chosen) } };
}

export interface Invite {
  group: string;
  cert: string;
  window: SignalWindow;
}

/** 合言葉を、見えない文字・空白を除いた小文字にする */
export function cleanGroup(code: unknown): string {
  if (typeof code !== "string") return "";
  return [...stripInvisible(code).replace(/\s+/g, "").toLowerCase()].slice(0, GROUP_MAX).join("");
}

export function encodeInvite(inv: Invite): string {
  return toBase64Url(
    JSON.stringify([INVITE_VERSION, cleanGroup(inv.group), inv.cert, inv.window.start, inv.window.end]),
  );
}

export function decodeInvite(code: string): Invite | undefined {
  const text = fromBase64Url(code);
  if (text === undefined || text.length > 300) return undefined;
  let row: unknown;
  try {
    row = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(row) || row.length !== 5 || row[0] !== INVITE_VERSION) return undefined;
  const [, group, cert, start, end] = row;
  const g = cleanGroup(group);
  if (!g || typeof cert !== "string" || !CERT_RE.test(cert)) return undefined;
  if (!int(start, 0, 1440) || !int(end, 0, 1440)) return undefined;
  return { group: g, cert, window: normalizeWindow({ start, end }) };
}

export type Incoming = { kind: "result"; result: SharedResult } | { kind: "invite"; invite: Invite };

/**
 * リンク（または # 以降だけ、またはコードだけ）を読み取る。
 * 例: https://example.github.io/app/#f=XXXX / #join=XXXX / XXXX（結果のコードとして読む）
 */
export function parseIncoming(input: string): Incoming | undefined {
  const text = input.trim();
  const hashAt = text.indexOf("#");
  const fragment = hashAt >= 0 ? text.slice(hashAt + 1) : text;
  const params = new URLSearchParams(fragment.includes("=") ? fragment : `f=${fragment}`);
  const f = params.get("f");
  if (f) {
    const result = decodeResult(f);
    return result ? { kind: "result", result } : undefined;
  }
  const j = params.get("join");
  if (j) {
    const invite = decodeInvite(j);
    return invite ? { kind: "invite", invite } : undefined;
  }
  return undefined;
}

/**
 * 同じ人・同じ日・同じ問題の結果は 1 つにまとめる（新しく受け取ったほうを残す）。
 * 人は端末 ID で見分ける。ID のない古いリンクどうしだけ名前で見分ける。
 */
export function mergeFriend(list: readonly FriendResult[], incoming: FriendResult, max = 300): FriendResult[] {
  const key = (r: FriendResult) => `${r.from ? `id:${r.from}` : `name:${r.nickname}`}|${r.day}|${r.cert}|${r.qid}`;
  const rest = list.filter((r) => key(r) !== key(incoming));
  return [incoming, ...rest].sort((a, b) => b.receivedAt - a.receivedAt).slice(0, max);
}
