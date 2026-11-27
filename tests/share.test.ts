import { describe, expect, it } from "vitest";
import {
  cleanGroup,
  cleanNickname,
  decodeInvite,
  decodeResult,
  encodeInvite,
  encodeResult,
  mergeFriend,
  parseIncoming,
  type SharedResult,
  verifyResult,
} from "../src/lib/share";
import type { FriendResult, Question } from "../src/lib/types";

const sample: SharedResult = {
  nickname: "こはる",
  from: "k0haru2a9x",
  cert: "saa",
  day: "2026-11-27",
  qid: "saa-b2-031",
  chosen: [0, 3],
  correct: false,
  status: "late",
  minutesAfter: 23,
  seconds: 48,
  streak: 12,
  groupTag: "1x2y3z",
};
const enc = (row: unknown) => Buffer.from(JSON.stringify(row)).toString("base64url");

describe("結果の共有リンク", () => {
  it("書いて読むと元に戻る", () => {
    expect(decodeResult(encodeResult(sample))).toEqual(sample);
    expect(decodeResult(encodeResult({ ...sample, status: "ontime", correct: true, chosen: [2] }))).toMatchObject({
      status: "ontime",
      correct: true,
      chosen: [2],
    });
  });
  it("短い（QR にしやすい）", () => {
    const url = `https://example.github.io/ichimon-real/#f=${encodeResult(sample)}`;
    expect(url.length).toBeLessThan(200);
  });
  it("古い形（版 1・端末 ID なし）のリンクも読める", () => {
    const r = decodeResult(enc([1, "そら", "saa", "2026-11-27", "saa-001", "2", 1, "o", 3, 20, 5]));
    expect(r).toMatchObject({ nickname: "そら", from: "", groupTag: "", chosen: [2] });
  });
  it("壊れた・細工したコードは読まない", () => {
    expect(decodeResult("")).toBeUndefined();
    expect(decodeResult("!!!")).toBeUndefined();
    expect(decodeResult(enc({ a: 1 }))).toBeUndefined();
    expect(decodeResult(enc([2, "x", "saa", "2026-11-27", "q", "0", 1, "o", 0, 1, 1]))).toBeUndefined();
    expect(decodeResult(enc([1, "x", "SAA<script>", "2026-11-27", "q", "0", 1, "o", 0, 1, 1]))).toBeUndefined();
    expect(decodeResult(enc([1, "x", "saa", "2026-13-01", "q", "0", 1, "o", 0, 1, 1]))).toBeUndefined();
    expect(decodeResult(enc([1, "x", "saa", "2026-11-27", "q", "0", 1, "o", -1, 1, 1]))).toBeUndefined();
    expect(decodeResult(enc([2, "x", "saa", "2026-11-27", "q", "0", 1, "o", 0, 1, 1, "BAD ID", ""]))).toBeUndefined();
  });
  it("選んだ番号は 0〜5 だけ受け付ける（保存データの検査とそろえる）", () => {
    expect(decodeResult(enc([1, "x", "saa", "2026-11-27", "q", "5", 1, "o", 0, 1, 1]))?.chosen).toEqual([5]);
    expect(decodeResult(enc([1, "x", "saa", "2026-11-27", "q", "6", 1, "o", 0, 1, 1]))).toBeUndefined();
    expect(decodeResult(enc([1, "x", "saa", "2026-11-27", "q", "9", 1, "o", 0, 1, 1]))).toBeUndefined();
    expect(decodeResult(enc([1, "x", "saa", "2026-11-27", "q", "0.1.2.3.4.5.0", 1, "o", 0, 1, 1]))).toBeUndefined();
  });
  it("名前は見えない文字を除いて 12 文字までにする", () => {
    expect(cleanNickname("  ゆず\u202e\u0007\u200b  ")).toBe("ゆず");
    expect(cleanNickname("あいうえおかきくけこさしすせそ")).toBe("あいうえおかきくけこさし");
    expect(cleanNickname(42)).toBe("");
    expect(decodeResult(enc([1, "", "saa", "2026-11-27", "q", "0", 1, "o", 0, 1, 1]))?.nickname).toBe("名なし");
  });
});

describe("受け取った結果の確かめ", () => {
  const q: Question = {
    id: "saa-b2-031",
    domain: "d1",
    q: "問題",
    choices: ["a", "b", "c", "d"],
    answer: [1, 2],
    exp: "",
  };
  it("正誤はリンクの値を信じず、手元の正解で計算し直す", () => {
    const lie = { ...sample, chosen: [0], correct: true };
    const v = verifyResult(lie, q, { myGroupTag: "other" });
    expect(v.ok && v.result.correct).toBe(false);
    const truth = { ...sample, chosen: [1, 2], correct: false };
    const w = verifyResult(truth, q, { myGroupTag: "other" });
    expect(w.ok && w.result.correct).toBe(true);
  });
  it("手元にない問題・選択肢の数と合わない番号は受け取らない", () => {
    expect(verifyResult(sample, undefined, { myGroupTag: "x" }).ok).toBe(false);
    expect(verifyResult({ ...sample, chosen: [4] }, q, { myGroupTag: "x" }).ok).toBe(false);
  });
  it("合言葉が同じなら、その日の 1 問と同じ問題かも確かめる", () => {
    expect(verifyResult(sample, q, { myGroupTag: sample.groupTag, expectedQid: "saa-001" }).ok).toBe(false);
    expect(verifyResult(sample, q, { myGroupTag: sample.groupTag, expectedQid: "saa-b2-031" }).ok).toBe(true);
    // 合言葉が違えば、その日の問題は分からないので確かめない
    expect(verifyResult(sample, q, { myGroupTag: "other", expectedQid: "saa-001" }).ok).toBe(true);
  });
});

describe("招待リンク", () => {
  it("合言葉・資格・時間帯を渡せる", () => {
    const inv = { group: "Benkyo 2026", cert: "ap", window: { start: 480, end: 1320 } };
    expect(decodeInvite(encodeInvite(inv))).toEqual({ group: "benkyo2026", cert: "ap", window: inv.window });
  });
  it("時間帯がおかしければ直す", () => {
    expect(decodeInvite(enc([1, "g", "ap", 600, 600]))?.window).toEqual({ start: 600, end: 630 });
  });
  it("合言葉から見えない文字（ゼロ幅・向きを変える記号・制御文字）を除く", () => {
    expect(cleanGroup("ab\u200bc\u202e\u0000d")).toBe("abcd");
    expect(decodeInvite(enc([1, "g\u200b1", "ap", 540, 1260]))?.group).toBe("g1");
    expect(decodeInvite(enc([1, "\u200b\u202e", "ap", 540, 1260]))).toBeUndefined();
  });
});

describe("リンクの読み取り", () => {
  it("URL 全体・# 以降・コードだけ のどれでも読める", () => {
    const code = encodeResult(sample);
    expect(parseIncoming(`https://example.github.io/ichimon-real/#f=${code}`)?.kind).toBe("result");
    expect(parseIncoming(`#f=${code}`)?.kind).toBe("result");
    expect(parseIncoming(` ${code} `)?.kind).toBe("result");
    const inv = encodeInvite({ group: "g1", cert: "saa", window: { start: 540, end: 1260 } });
    expect(parseIncoming(`https://example.github.io/ichimon-real/#join=${inv}`)?.kind).toBe("invite");
    expect(parseIncoming("https://example.github.io/ichimon-real/")).toBeUndefined();
    expect(parseIncoming("こんにちは")).toBeUndefined();
  });
});

describe("受け取った結果のまとめ", () => {
  const { groupTag: _t, ...base } = sample;
  const f = (over: Partial<FriendResult>): FriendResult => ({ ...base, receivedAt: 1, ...over });
  it("同じ人（端末 ID）・同じ日・同じ問題は新しいほうだけ残す", () => {
    const list = mergeFriend(
      [f({ receivedAt: 1 }), f({ from: "sora000001", nickname: "そら", receivedAt: 2 })],
      f({ receivedAt: 3 }),
    );
    expect(list.map((r) => [r.nickname, r.receivedAt])).toEqual([
      ["こはる", 3],
      ["そら", 2],
    ]);
  });
  it("名前がなくても、端末が違えば別の人として残す", () => {
    let list: FriendResult[] = [];
    list = mergeFriend(list, f({ nickname: "名なし", from: "aaaaaaaaaa", receivedAt: 1 }));
    list = mergeFriend(list, f({ nickname: "名なし", from: "bbbbbbbbbb", receivedAt: 2 }));
    expect(list).toHaveLength(2);
  });
  it("端末 ID のない古いリンクどうしは名前で見分ける", () => {
    let list: FriendResult[] = [];
    list = mergeFriend(list, f({ nickname: "そら", from: "", receivedAt: 1 }));
    list = mergeFriend(list, f({ nickname: "そら", from: "", receivedAt: 2 }));
    expect(list).toHaveLength(1);
  });
  it("上限を超えたら古いものから消す", () => {
    let list: FriendResult[] = [];
    for (let i = 0; i < 10; i++)
      list = mergeFriend(list, f({ from: `n00000000${i}`, nickname: `n${i}`, receivedAt: i }), 5);
    expect(list.map((r) => r.nickname)).toEqual(["n9", "n8", "n7", "n6", "n5"]);
  });
});
