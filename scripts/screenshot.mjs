// ビルド済みの dist/ を GitHub Pages と同じ形（/ichimon-real/）で配り、
// お試し表示（?demo=1、架空の記録）をスマホの幅で開いてスクリーンショットを docs/ に撮る。
// 使い方: npm run build && CHROME_PATH=/path/to/chrome npm run screenshot
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveDist } from "./serve-dist.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const docs = join(root, "docs");
const { origin, BASE, close } = await serveDist();

// 2026-11-27（金）7:30 日本時間。合図（9:00〜21:00 のどこか）の前
const MORNING = Date.UTC(2026, 10, 26, 22, 30);

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "ja-JP",
  timezoneId: "Asia/Tokyo",
  colorScheme: "light",
  serviceWorkers: "block",
  // 画面全体を撮るときに下のタブを一時的に止める style を差し込むため
  bypassCSP: true,
});
const errors = [];
const shots = [];

async function open(now, extra = "") {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${origin}${BASE}?demo=1&now=${now}${extra}`);
  await page.locator(".top-date").waitFor();
  return page;
}

async function shot(page, name, fullPage = false) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 0) throw new Error(`${name}: 横にはみ出しています（${overflow}px）`);
  // 画面全体を撮るときは、下に固定したタブが途中に写らないよう一番下に置く
  const tag = fullPage ? await page.addStyleTag({ content: ".tabbar{position:static}.app{min-height:0}" }) : null;
  await page.screenshot({ path: join(docs, name), fullPage });
  await tag?.evaluate((el) => el.remove());
  shots.push(name);
}

try {
  // 1) 合図の前
  const morning = await open(MORNING);
  await shot(morning, "waiting.png");
  const signal = Number(await morning.evaluate(() => document.documentElement.dataset.demoSignal));
  const answer = (await morning.evaluate(() => document.documentElement.dataset.demoAnswer)).split(",").map(Number);
  await morning.close();

  // 2) 合図の瞬間（3・2・1 → 今だ！）
  const page = await open(signal - 2600);
  await page.locator(".signal-count").waitFor();
  await page.waitForTimeout(1200);
  await shot(page, "countdown.png");
  await page.locator(".signal-overlay.go").waitFor();
  await page.waitForTimeout(600);
  await shot(page, "signal.png");
  await page.locator(".signal-overlay").waitFor({ state: "detached", timeout: 6000 });

  // 3) 友達の結果は、答えるまでぼかす
  await page.locator(".tab", { hasText: "友達" }).click();
  await page.waitForTimeout(200);
  await shot(page, "friends-hidden.png");
  await page.locator(".tab", { hasText: "今日" }).click();

  // 4) 問題に答える（残り時間つき）
  for (const i of answer) await page.locator(".choice").nth(i).click();
  await page.waitForTimeout(300);
  await shot(page, "question.png");
  await page.getByRole("button", { name: "これで答える" }).click();
  await page.waitForTimeout(400);
  await shot(page, "result.png", true);
  const card = await page.locator("canvas.card-preview").evaluate((c) => c.toDataURL("image/png"));
  await writeFile(join(docs, "card.png"), Buffer.from(card.split(",")[1], "base64"));
  shots.push("card.png");

  // 5) 答えたあとの友達と記録
  await page.locator(".tab", { hasText: "友達" }).click();
  await page.waitForTimeout(200);
  await shot(page, "friends.png");
  await page.locator(".tab", { hasText: "記録" }).click();
  await page.waitForTimeout(200);
  await shot(page, "records.png", true);
  await page.close();

  // 6) 合図から 25 分後に開いた（遅刻）
  const late = await open(signal + 25 * 60_000);
  await shot(late, "late.png");
  await late.close();

  if (errors.length > 0) throw new Error(`ページでエラーが出ました:\n${errors.join("\n")}`);
  console.log(`screenshots: ${shots.join(", ")} → ${docs}`);
} finally {
  await browser.close();
  close();
}
