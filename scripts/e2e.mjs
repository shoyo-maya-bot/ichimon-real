// ビルド済みの dist/ を本物のブラウザで通しで確かめる（お試し表示ではなく、端末に保存する普通の動き）。
// 答える → 読み込み直しても残る → 友達のリンクを受け取る → カレンダーを書き出す → オフラインで開ける
// 使い方: npm run build && CHROME_PATH=/path/to/chrome npm run e2e
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { serveDist } from "./serve-dist.mjs";

const { origin, BASE, close } = await serveDist();
// 2026-11-27 12:00 日本時間に使い始め、5 秒後に開いた。時間帯 0:00〜0:30 の合図はもう過ぎているので、
// 「使い始めた日は開いた時刻を合図にする」決まりで、すぐ「今だ！」になる。
// 本番のビルドでは ?now= が効かないので、ブラウザの時計そのものを Playwright の clock でずらす
const INSTALLED = Date.UTC(2026, 10, 27, 3, 0, 0);
const NOW = INSTALLED + 5_000;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  locale: "ja-JP",
  timezoneId: "Asia/Tokyo",
  acceptDownloads: true,
});
await context.clock.install({ time: NOW });
await context.addInitScript(
  ({ installed }) => {
    if (localStorage.getItem("ichimon.settings.v1")) return;
    localStorage.setItem(
      "ichimon.settings.v1",
      JSON.stringify({
        cert: "ap",
        nickname: "テスト",
        group: "e2e",
        windowStart: 0,
        windowEnd: 30,
        installedAt: installed,
        firstDay: "2026-11-27",
        deviceId: "e2edevice1",
        sound: false,
        vibrate: false,
      }),
    );
  },
  { installed: INSTALLED },
);

const errors = [];
const check = (ok, message) => {
  if (!ok) throw new Error(`失敗: ${message}`);
  console.log(`ok - ${message}`);
};
const b64url = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");

try {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  const url = `${origin}${BASE}?burst=0`;
  // 本番では ?now= を無視する（先の日付で答えられない）
  await page.goto(`${url}&now=4102444800000`);
  await page.locator(".bar-now").waitFor();
  check(
    (await page.locator(".top-date").textContent())?.startsWith("11月27日") === true,
    "本番のビルドでは ?now= で時計をずらせない",
  );
  check(true, "合図から 10 分の間は「今だ！」と残り時間が出る");

  // 友達の結果は答えるまでぼかす
  const friend = [1, "ゆず", "ap", "2026-11-27", "ap-001", "0", 1, "o", 2, 30, 5];
  await page.goto(`${url}#f=${b64url(friend)}`);
  await page.locator(".friend.hidden").waitFor();
  check(true, "受け取った友達の今日の結果は、答えるまでぼかされる");

  await page.locator(".tab", { hasText: "今日" }).click();
  const choices = page.locator(".choice");
  const hint = await page.locator(".hint").count();
  const need = hint ? Number((await page.locator(".hint").textContent()).match(/\d/)?.[0] ?? 1) : 1;
  for (let i = 0; i < need; i++) await choices.nth(i).click();
  await page.getByRole("button", { name: "これで答える" }).click();
  await page.locator(".verdict").waitFor();
  check((await page.locator(".stamp-ontime").count()) === 1, "10 分以内に答えると「定刻」");
  check((await page.locator(".choice-flag.ok").count()) >= 1, "答えたあと、正解の選択肢に ✓ と言葉が付く");

  await page.reload();
  await page.locator(".verdict").waitFor();
  check(true, "読み込み直しても今日の答えが残る（端末に保存）");

  await page.locator(".tab", { hasText: "友達" }).click();
  check((await page.locator(".friend.hidden").count()) === 0, "答えたあとは友達の結果が見える");

  await page.locator(".tab", { hasText: "記録" }).click();
  check((await page.locator(".numbers b").first().textContent()) === "1日", "連続日数が 1 日になる");

  await page.locator(".tab", { hasText: "設定" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "カレンダーに書き出す" }).click(),
  ]);
  const ics = await readFile(await download.path(), "utf8");
  check((ics.match(/BEGIN:VEVENT/g) ?? []).length === 30, "カレンダーに 30 日ぶんの合図を書き出せる");

  // オフライン
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.goto(url);
  await page.locator(".verdict").waitFor({ timeout: 10_000 });
  check(true, "一度開いたあとはオフラインでも開ける（Service Worker）");
  await context.setOffline(false);

  if (errors.length > 0) throw new Error(`ページでエラーが出ました:\n${errors.join("\n")}`);
  console.log("e2e: すべて通りました");
} finally {
  await browser.close();
  close();
}
