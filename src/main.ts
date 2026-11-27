// 起動・画面の切り替え・1 秒ごとの見張り（合図の時刻が来たら演出と通知）
import { App, type Tab } from "./app";
import { clockOffset, isFramed } from "./lib/env";
import type { Phase } from "./lib/schedule";
import { parseIncoming } from "./lib/share";
import { browserKeyValue, memoryKeyValue } from "./lib/storage";
import type { DataIndex, Question } from "./lib/types";
import { h, toast } from "./ui/dom";
import { playSignal, setBadge, showSignalNotification, unlockAudio } from "./ui/signal";
import { updateTicks, viewFriends, viewRecords, viewSettings, viewToday } from "./views";

const root = document.getElementById("app") as HTMLElement;
const tabs = document.getElementById("tabs") as HTMLElement;

const params = new URLSearchParams(location.search);
const demo = params.get("demo") === "1";
// ?now=<ミリ秒> で画面の時計をずらす（お試し表示と開発サーバーだけ。本番では効かない）
const offset = clockOffset(location.search, { demo, dev: import.meta.env.DEV }, Date.now());

const TABS: { id: Tab; label: string; mark: string }[] = [
  { id: "today", label: "今日", mark: "◉" },
  { id: "records", label: "記録", mark: "▦" },
  { id: "friends", label: "友達", mark: "◎" },
  { id: "settings", label: "設定", mark: "≡" },
];

let app: App;

function render(): void {
  const view =
    app.tab === "today"
      ? viewToday(app, render)
      : app.tab === "records"
        ? viewRecords(app)
        : app.tab === "friends"
          ? viewFriends(app, render)
          : viewSettings(app, render);
  const banner = app.demo
    ? h("p", { class: "note", role: "note" }, "お試し表示（架空の記録。何も保存しません）")
    : null;
  root.replaceChildren(...(banner ? [banner] : []), ...view);
  const phase = app.phase();
  tabs.replaceChildren(
    ...TABS.map((t) =>
      h(
        "button",
        {
          type: "button",
          class: "tab",
          "aria-current": app.tab === t.id ? "page" : undefined,
          onclick: () => {
            app.tab = t.id;
            render();
            window.scrollTo({ top: 0 });
          },
        },
        h("span", { class: "tab-mark", "aria-hidden": "true" }, t.mark),
        t.label,
        t.id === "today" && (phase === "now" || phase === "late")
          ? h("span", { class: "dot", "aria-label": "未回答" })
          : null,
      ),
    ),
  );
  document.title = phase === "now" ? "今だ！ — 今だ！一問" : "今だ！一問";
  if (app.demo) {
    // お試し表示だけ: スクリーンショットの台本が合図の時刻と正解を知るための印
    document.documentElement.dataset.demoSignal = String(app.signalFor(app.today()).getTime());
    document.documentElement.dataset.demoAnswer = app.todayQuestion()?.answer.join(",") ?? "";
  }
}

async function takeHash(): Promise<void> {
  if (!location.hash || location.hash.length < 3) return;
  // ほかのサイトの枠の中では、リンクの中身を受け取らない
  if (isFramed(window)) return;
  const incoming = parseIncoming(location.hash);
  history.replaceState(null, "", location.pathname + location.search);
  if (!incoming) {
    toast("リンクを読み取れませんでした");
    return;
  }
  toast(await app.receive(incoming));
  render();
}

/** 「今だ！」の演出を 1 日 1 回だけにするための印 */
function burstShown(day: string): boolean {
  try {
    return sessionStorage.getItem("ichimon.burst") === day;
  } catch {
    return false;
  }
}
function markBurst(day: string): void {
  try {
    sessionStorage.setItem("ichimon.burst", day);
  } catch {
    // 保存できなくても続ける
  }
}

let lastPhase: Phase | undefined;
let lastDay = "";
let countdownDay = "";

function tick(): void {
  const now = app.now();
  const day = app.today();
  const phase = app.phase();
  const visible = document.visibilityState === "visible";

  // 合図の 3 秒前から数える（画面を見ているときだけ）
  if (phase === "waiting" && visible && countdownDay !== day) {
    const signal = app.signalFor(day).getTime();
    if (signal - now <= 3_200) {
      countdownDay = day;
      markBurst(day);
      playSignal(() => app.now(), app.settings, signal);
    }
  }

  if (day !== lastDay || phase !== lastPhase) {
    const signalNow = lastPhase === "waiting" && phase === "now" && day === lastDay;
    lastDay = day;
    lastPhase = phase;
    if (signalNow) {
      if (!visible) showSignalNotification(day);
      else if (!burstShown(day)) {
        markBurst(day);
        playSignal(() => app.now(), app.settings);
      }
      app.tab = app.extra ? app.tab : "today";
    }
    setBadge(phase === "now" || phase === "late");
    render();
  }
  updateTicks(now);
}

async function boot(): Promise<void> {
  let index: DataIndex;
  try {
    const res = await fetch("data/index.json");
    if (!res.ok) throw new Error(String(res.status));
    index = (await res.json()) as DataIndex;
  } catch {
    root.replaceChildren(h("p", null, "問題の一覧を読み込めませんでした。通信を確かめて開き直してください。"));
    return;
  }
  const store = demo ? { kv: memoryKeyValue(), persistent: false } : browserKeyValue();
  app = new App(index, {
    kv: store.kv,
    persistent: store.persistent,
    demo,
    now: () => Date.now() + offset,
    baseUrl: () => `${location.origin}${location.pathname}`,
    fetchQuestions: async (certId) => {
      const res = await fetch(`data/${encodeURIComponent(certId)}.json`);
      if (!res.ok) throw new Error(`問題を読み込めませんでした（${res.status}）`);
      return ((await res.json()) as { questions: Question[] }).questions;
    },
  });
  app.onChange = render;
  app.onWarn = (message) => toast(message);
  try {
    await app.init();
  } catch {
    toast("問題を読み込めませんでした");
  }
  const t = params.get("tab");
  if (t === "records" || t === "friends" || t === "settings") app.tab = t;
  await takeHash();
  window.addEventListener("hashchange", () => {
    takeHash();
  });
  // 最初のタップで音を出せるようにしておく（ブラウザの自動再生の制限）
  document.addEventListener("pointerdown", unlockAudio, { once: true, capture: true });

  lastPhase = app.phase();
  lastDay = app.today();
  render();
  // 合図から 10 分の間に開いたら、まず「今だ！」
  if (lastPhase === "now" && app.tab === "today" && !burstShown(lastDay) && params.get("burst") !== "0") {
    markBurst(lastDay);
    playSignal(() => app.now(), app.settings);
  }
  setBadge(lastPhase === "now" || lastPhase === "late");
  setInterval(tick, 250);
  document.addEventListener("visibilitychange", tick);

  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

boot();
