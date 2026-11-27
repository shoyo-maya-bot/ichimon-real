// 「今だ！」の演出と、合図の知らせ（通知・振動・音・アプリのバッジ）
import { h } from "./dom";

let running = false;

/**
 * 合図の画面を出す。countdownUntil を渡すと、その時刻まで 3・2・1 と数えてから「今だ！」。
 * 渡さなければ「今だ！」だけ。終わったら（または押したら）閉じる。
 */
export function playSignal(now: () => number, feel: Feel, countdownUntil?: number): Promise<void> {
  if (running) return Promise.resolve();
  running = true;
  const count = h("div", { class: "signal-count", "aria-hidden": "true" });
  const word = h("div", { class: "signal-word" }, "今だ！");
  const sub = h("div", { class: "signal-sub" }, "10分以内に1問");
  const overlay = h(
    "div",
    { class: "signal-overlay", role: "alertdialog", "aria-label": "今だ！ 10分以内に1問" },
    h("div", { class: "ring" }),
    h("div", { class: "ring r2" }),
    h("div", { class: "signal-stack" }, countdownUntil ? count : null, word, sub),
  );
  document.body.appendChild(overlay);

  return new Promise((resolve) => {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      overlay.classList.add("leave");
      setTimeout(() => {
        overlay.remove();
        running = false;
        resolve();
      }, 360);
    };
    const go = () => {
      count.remove();
      overlay.classList.add("go");
      buzz(feel);
      setTimeout(close, 1700);
    };
    overlay.addEventListener("click", () => {
      if (overlay.classList.contains("go")) close();
    });
    if (!countdownUntil) {
      requestAnimationFrame(go);
      return;
    }
    const step = () => {
      const left = countdownUntil - now();
      if (left <= 0) return go();
      const n = Math.ceil(left / 1000);
      if (count.textContent !== String(n)) {
        count.textContent = String(n);
        count.classList.toggle("fill", n === 1);
      }
      setTimeout(step, 100);
    };
    step();
  });
}

/** 合図のときの音と振動（設定で切り替える） */
export interface Feel {
  sound: boolean;
  vibrate: boolean;
}

let audio: AudioContext | undefined;

function audioContext(): AudioContext | undefined {
  const Ctor = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!Ctor) return undefined;
  audio ??= new Ctor();
  return audio;
}

/**
 * 音を出せるようにしておく。ブラウザは、人が画面に触れたときにしか音を鳴らし始めない（自動再生の制限）。
 * 最初のタップでこれを呼ぶと、あとで合図が来たときに音が出せる。
 */
export function unlockAudio(): void {
  try {
    const ctx = audioContext();
    if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
  } catch {
    // 音に対応していない
  }
}

/**
 * 振動と短い 2 音。設定で切ったもの・使えない環境では何もしない。
 * iPhone のブラウザは振動（navigator.vibrate）に対応していない。
 */
export function buzz(feel: Feel): void {
  if (feel.vibrate) {
    try {
      navigator.vibrate?.([180, 80, 180]);
    } catch {
      // 振動できない端末
    }
  }
  if (!feel.sound) return;
  try {
    const ctx = audioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const t = ctx.currentTime;
    for (const [freq, at] of [
      [988, 0],
      [1319, 0.16],
    ] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.32);
      o.connect(g).connect(ctx.destination);
      o.start(t + at);
      o.stop(t + at + 0.34);
    }
  } catch {
    // 操作の前は音を出せないブラウザがある
  }
}

export function notificationState(): "unsupported" | NotificationPermission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export async function askNotification(): Promise<NotificationPermission | "unsupported"> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** 端末の通知を出す（アプリが開いている・裏に回っている間だけ届く） */
export async function showSignalNotification(day: string): Promise<boolean> {
  if (notificationState() !== "granted") return false;
  const options: NotificationOptions = {
    body: "10分以内に今日の1問に答えよう",
    tag: `signal-${day}`,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    requireInteraction: true,
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification("今だ！", options);
      return true;
    }
    new Notification("今だ！", options);
    return true;
  } catch {
    return false;
  }
}

/** ホーム画面のアイコンの数字（対応している端末だけ） */
export function setBadge(on: boolean): void {
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (on) nav.setAppBadge?.(1)?.catch(() => {});
    else nav.clearAppBadge?.()?.catch(() => {});
  } catch {
    // 対応していない
  }
}
