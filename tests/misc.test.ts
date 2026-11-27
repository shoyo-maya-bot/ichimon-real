import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { atMinutes } from "../src/lib/day";
import { buildIcs, foldLine } from "../src/lib/ics";
import { plainText, richTokens } from "../src/lib/rich";
import { signalAt } from "../src/lib/schedule";
import type { DataIndex, Question } from "../src/lib/types";

describe("カレンダー（.ics）", () => {
  const ics = buildIcs({
    from: "2026-11-27",
    days: 3,
    signalFor: (d) => signalAt("abc123", d, { start: 540, end: 1260 }),
    appUrl: "https://example.github.io/ichimon-real/",
    uidSeed: "x1",
    now: new Date("2026-11-27T00:00:00Z"),
  });
  it("日ごとに合図の時刻で予定と通知を作る", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(3);
    const at = signalAt("abc123", "2026-11-28", { start: 540, end: 1260 });
    const stamp = at.toISOString().replace(/[-:]/g, "").replace(".000", "");
    expect(ics).toContain(`DTSTART:${stamp}`);
    expect(ics).toContain("UID:2026-11-28-x1@ichimon-real");
    expect(ics).toContain("DURATION:PT10M");
  });
  it("合言葉そのものは書かない", () => {
    expect(ics).not.toContain("abc123");
  });
  it("行は CRLF で、75 バイトを超えない", () => {
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
  });
  it("折り返しでマルチバイト文字を割らない", () => {
    const folded = foldLine(`SUMMARY:${"今だ".repeat(40)}`);
    const joined = folded.replace(/\r\n /g, "");
    expect(joined).toBe(`SUMMARY:${"今だ".repeat(40)}`);
  });
  it("時刻は UTC で書く（日本時間 9:05 → 0:05Z）", () => {
    const one = buildIcs({
      from: "2026-11-27",
      days: 1,
      signalFor: () => atMinutes("2026-11-27", 545),
      appUrl: "https://example.github.io/",
      uidSeed: "s",
      now: new Date(0),
    });
    expect(one).toContain("DTSTART:20261127T000500Z");
  });
});

describe("太字の印", () => {
  it("** で囲んだところだけ太字", () => {
    expect(richTokens("覚え方：**比較で確かめる**。")).toEqual([
      { text: "覚え方：", bold: false },
      { text: "比較で確かめる", bold: true },
      { text: "。", bold: false },
    ]);
  });
  it("閉じていない ** は文字のまま", () => {
    expect(plainText("a**b")).toBe("a**b");
    expect(richTokens("<b>x</b>")).toEqual([{ text: "<b>x</b>", bold: false }]);
  });
});

describe("取り込んだ問題データ", () => {
  const dir = join(process.cwd(), "public", "data");
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as DataIndex;
  it("出典の版が記録されている", () => {
    expect(index.source.repo).toBe("https://github.com/shoyo-maya-bot/goukaku-marksheet");
    expect(index.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(index.certs.length).toBeGreaterThan(0);
  });
  it("index.json と資格ごとのファイルが合っている", () => {
    const files = readdirSync(dir).filter((f) => f !== "index.json");
    expect(files.sort()).toEqual(index.certs.map((c) => `${c.id}.json`).sort());
  });
  for (const cert of index.certs) {
    it(`${cert.short}: 問題の形が正しい`, () => {
      const data = JSON.parse(readFileSync(join(dir, `${cert.id}.json`), "utf8")) as { questions: Question[] };
      expect(data.questions).toHaveLength(cert.count);
      const domains = new Set(cert.domains.map((d) => d.id));
      const ids = new Set<string>();
      for (const q of data.questions) {
        expect(ids.has(q.id)).toBe(false);
        ids.add(q.id);
        expect(domains.has(q.domain)).toBe(true);
        expect(q.choices.length).toBeGreaterThanOrEqual(2);
        expect(q.choices.length).toBeLessThanOrEqual(6);
        expect(q.answer.length).toBeGreaterThanOrEqual(1);
        for (const a of q.answer) expect(a >= 0 && a < q.choices.length).toBe(true);
      }
    });
  }
});
