// シェア用の結果カード（1080×1350 の画像）を canvas で描く。
// 問題文と答えは描かない（まだ答えていない友達のネタばれにならないように）
import { formatAfter, formatDayJa } from "../lib/day";
import type { Attendance } from "../lib/stats";

export interface CardData {
  day: string;
  certShort: string;
  domainName: string;
  status: "ontime" | "late";
  minutesAfter: number;
  correct: boolean;
  seconds: number;
  streak: number;
  nickname: string;
  /** 直近 14 日の出席（古い順） */
  marks: Attendance[];
}

export const CARD_W = 1080;
export const CARD_H = 1350;

const C = {
  paper: "#ffffff",
  ink: "#23252a",
  pencil: "#686c75",
  guide: "#cf334d",
  line: "#f0b3bd",
  wash: "#fdecef",
  ok: "#17755f",
  late: "#87560c",
};
const FONT = '"Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic UI", sans-serif';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function drawResultCard(canvas: HTMLCanvasElement, d: CardData): void {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.textBaseline = "alphabetic";

  // 用紙
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 4;
  roundRect(ctx, 40, 40, CARD_W - 80, CARD_H - 80, 18);
  ctx.stroke();
  // タイミングマーク
  ctx.fillStyle = C.ink;
  for (let y = 90; y < CARD_H - 90; y += 54) ctx.fillRect(70, y, 18, 12);

  const left = 130;
  // 見出し
  ctx.fillStyle = C.guide;
  ctx.font = `800 40px ${FONT}`;
  ctx.fillText("今だ！一問", left, 135);
  ctx.fillStyle = C.pencil;
  ctx.font = `500 36px ${FONT}`;
  ctx.fillText(`${formatDayJa(d.day)}　${d.certShort}`, left, 195);

  // はんこ（定刻・遅刻）
  const stampColor = d.status === "ontime" ? C.guide : C.late;
  ctx.save();
  ctx.translate(800, 360);
  ctx.rotate((-8 * Math.PI) / 180);
  ctx.strokeStyle = stampColor;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(0, 0, 150, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 124, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = stampColor;
  ctx.textAlign = "center";
  ctx.font = `900 92px ${FONT}`;
  ctx.fillText(d.status === "ontime" ? "定刻" : "遅刻", 0, d.status === "ontime" ? 32 : 14);
  if (d.status === "late") {
    const after = `${formatAfter(d.minutesAfter)}後`;
    ctx.font = `800 ${after.length > 5 ? 30 : 40}px ${FONT}`;
    ctx.fillText(after, 0, 72);
  }
  ctx.restore();
  ctx.textAlign = "left";

  // 正解・不正解（マークシートの楕円を塗る）
  const bx = left;
  const by = 300;
  ctx.lineWidth = 6;
  ctx.strokeStyle = d.correct ? C.ok : C.guide;
  ctx.fillStyle = d.correct ? C.ok : C.paper;
  roundRect(ctx, bx, by, 96, 170, 48);
  ctx.fill();
  ctx.stroke();
  if (!d.correct) {
    ctx.beginPath();
    ctx.moveTo(bx + 18, by + 40);
    ctx.lineTo(bx + 78, by + 130);
    ctx.moveTo(bx + 78, by + 40);
    ctx.lineTo(bx + 18, by + 130);
    ctx.stroke();
  }
  ctx.fillStyle = d.correct ? C.ok : C.guide;
  ctx.font = `900 120px ${FONT}`;
  ctx.fillText(d.correct ? "正解" : "不正解", bx + 130, by + 132);

  // 分野
  ctx.fillStyle = C.pencil;
  ctx.font = `500 34px ${FONT}`;
  const domain = d.domainName.length > 24 ? `${d.domainName.slice(0, 23)}…` : d.domainName;
  ctx.fillText(domain, left, 572);

  // 数字の欄（答えた秒数・連続日数）
  const boxY = 620;
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 4;
  roundRect(ctx, left, boxY, CARD_W - left - 90, 220, 14);
  ctx.stroke();
  ctx.beginPath();
  const mid = left + (CARD_W - left - 90) / 2;
  ctx.moveTo(mid, boxY);
  ctx.lineTo(mid, boxY + 220);
  ctx.stroke();
  const cell = (x: number, value: string, unit: string, label: string) => {
    ctx.fillStyle = C.ink;
    ctx.font = `900 104px ${FONT}`;
    ctx.fillText(value, x + 36, boxY + 128);
    const w = ctx.measureText(value).width;
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText(unit, x + 44 + w, boxY + 128);
    ctx.fillStyle = C.pencil;
    ctx.font = `500 30px ${FONT}`;
    ctx.fillText(label, x + 36, boxY + 186);
  };
  cell(left, String(Math.min(d.seconds, 5999)), "秒", "答えるまで");
  cell(mid, String(d.streak), "日", "連続");

  // 出席簿（直近 14 日）
  const rollY = 920;
  ctx.fillStyle = C.pencil;
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText("この 2 週間", left, rollY - 20);
  const cols = 14;
  const rw = (CARD_W - left - 90) / cols;
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 3;
  roundRect(ctx, left, rollY, rw * cols, 110, 10);
  ctx.stroke();
  const marks = d.marks.slice(-cols);
  while (marks.length < cols) marks.unshift("absent");
  marks.forEach((m, i) => {
    const x = left + i * rw;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(x, rollY);
      ctx.lineTo(x, rollY + 110);
      ctx.stroke();
    }
    const cx = x + rw / 2;
    const cy = rollY + 55;
    ctx.lineWidth = 5;
    if (m === "ontime") {
      ctx.strokeStyle = C.guide;
      ctx.beginPath();
      ctx.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx.stroke();
    } else if (m === "late") {
      ctx.strokeStyle = C.late;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 22);
      ctx.lineTo(cx + 22, cy + 18);
      ctx.lineTo(cx - 22, cy + 18);
      ctx.closePath();
      ctx.stroke();
    } else if (m === "absent") {
      ctx.strokeStyle = C.pencil;
      ctx.beginPath();
      ctx.moveTo(cx + 14, cy - 22);
      ctx.lineTo(cx - 14, cy + 22);
      ctx.stroke();
    }
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 3;
  });

  // 名前
  ctx.fillStyle = C.ink;
  ctx.font = `800 44px ${FONT}`;
  if (d.nickname) ctx.fillText(d.nickname, left, 1160);
  ctx.fillStyle = C.pencil;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText("1日1回、合図から10分以内に1問", left, 1220);
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
}
