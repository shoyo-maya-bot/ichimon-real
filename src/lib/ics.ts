// 合図の時刻をカレンダー（.ics）に書き出す。アプリを閉じていても、カレンダーの通知で気づけるようにする
import { addDays, type DayKey } from "./day";
import { ANSWER_WINDOW_MIN } from "./schedule";

export interface IcsOptions {
  /** 書き出す最初の日 */
  from: DayKey;
  days: number;
  /** その日の合図の時刻 */
  signalFor: (day: DayKey) => Date;
  appUrl: string;
  /** 予定の ID を合言葉ごとに分けるための値（合言葉そのものは入れない） */
  uidSeed: string;
  /** 予定を作った時刻 */
  now: Date;
}

function utcStamp(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** 1 行 75 バイトまでに折り返す（RFC 5545）。マルチバイト文字の途中では切らない */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // 2 行目以降は先頭の空白 1 バイトぶん短い
    if (bytes + n > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += n;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function buildIcs(o: IcsOptions): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ichimon-real//signal//JA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:今だ！一問の合図",
  ];
  for (let i = 0; i < o.days; i++) {
    const day = addDays(o.from, i);
    const at = o.signalFor(day);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${day}-${o.uidSeed}@ichimon-real`,
      `DTSTAMP:${utcStamp(o.now)}`,
      `DTSTART:${utcStamp(at)}`,
      `DURATION:PT${ANSWER_WINDOW_MIN}M`,
      `SUMMARY:${escapeText("今だ！ 10分以内に1問")}`,
      `DESCRIPTION:${escapeText(`アプリを開いて今日の1問に答える\n${o.appUrl}`)}`,
      `URL:${o.appUrl}`,
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText("今だ！ 10分以内に1問")}`,
      "TRIGGER:PT0M",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
