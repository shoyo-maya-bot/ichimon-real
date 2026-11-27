// リンクを QR コードにする（端末の中で作る。外部のサービスは使わない）
import { encode } from "uqr";

export function qrCanvas(text: string, scale = 6): HTMLCanvasElement {
  const qr = encode(text, { ecc: "M", border: 2 });
  const canvas = document.createElement("canvas");
  canvas.width = qr.size * scale;
  canvas.height = qr.size * scale;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000000";
    qr.data.forEach((row, y) => {
      row.forEach((on, x) => {
        if (on) ctx.fillRect(x * scale, y * scale, scale, scale);
      });
    });
  }
  canvas.className = "qr";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "共有リンクの QR コード");
  return canvas;
}
