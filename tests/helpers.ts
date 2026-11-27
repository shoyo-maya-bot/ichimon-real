// App を、ブラウザなしで動かすための道具（架空の問題・時計・保存先）
import { App } from "../src/app";
import { KEYS, type KeyValue, memoryKeyValue } from "../src/lib/storage";
import type { DataIndex, Question, Settings } from "../src/lib/types";

export const DOMAINS = [
  { id: "d1", name: "分野1" },
  { id: "d2", name: "分野2" },
];

export function fakeQuestions(cert: string, n = 20): Question[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${cert}-${String(i).padStart(3, "0")}`,
    domain: i % 2 === 0 ? "d1" : "d2",
    q: `${cert} の問題 ${i}`,
    choices: ["ア", "イ", "ウ", "エ"],
    answer: [i % 4],
    exp: "解説",
  }));
}

export const INDEX: DataIndex = {
  source: { repo: "https://example.com/source", commit: "0".repeat(40), license: "MIT" },
  certs: ["saa", "ap"].map((id) => ({
    id,
    name: id.toUpperCase(),
    short: id.toUpperCase(),
    code: `${id}-x`,
    tagline: "",
    domains: DOMAINS,
    count: 20,
  })),
};

export const WINDOW = { start: 9 * 60, end: 21 * 60 };

export function presetSettings(over: Partial<Settings> = {}): Settings {
  return {
    cert: "saa",
    nickname: "テスト",
    group: "g1",
    windowStart: WINDOW.start,
    windowEnd: WINDOW.end,
    installedAt: Date.UTC(2026, 9, 1),
    firstDay: "2026-10-01",
    deviceId: "testdev001",
    sound: true,
    vibrate: true,
    ...over,
  };
}

export interface Harness {
  app: App;
  kv: KeyValue;
  clock: { t: number };
  warnings: string[];
  fetched: string[];
}

/** 同じ kv・時計で App を作る（作り直すと「アプリを開き直した」のと同じ） */
export async function makeApp(
  opts: { kv?: KeyValue; clock?: { t: number }; settings?: Settings | null } = {},
): Promise<Harness> {
  const kv = opts.kv ?? memoryKeyValue();
  if (opts.settings !== null && !opts.kv) {
    kv.setItem(KEYS.settings, JSON.stringify(opts.settings ?? presetSettings()));
  }
  const clock = opts.clock ?? { t: Date.UTC(2026, 10, 27, 0, 0) };
  const warnings: string[] = [];
  const fetched: string[] = [];
  const app = new App(INDEX, {
    kv,
    persistent: true,
    now: () => clock.t,
    baseUrl: () => "https://example.github.io/ichimon-real/",
    random: () => 0.3,
    fetchQuestions: async (id) => {
      fetched.push(id);
      return fakeQuestions(id);
    },
  });
  app.onWarn = (m) => warnings.push(m);
  await app.init();
  return { app, kv, clock, warnings, fetched };
}
