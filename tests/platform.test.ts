// ブラウザまわり（時計のずらし・枠の中・Service Worker・音と振動・見た目の決まり）のテスト
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clockOffset, isFramed } from "../src/lib/env";
import { buzz } from "../src/ui/signal";

const root = process.cwd();

describe("?now= で時計をずらすのは、お試し表示と開発のときだけ", () => {
  const real = 1_000_000;
  it("本番では効かない", () => {
    expect(clockOffset("?now=4102444800000", { demo: false, dev: false }, real)).toBe(0);
  });
  it("お試し表示・開発では効く", () => {
    expect(clockOffset("?demo=1&now=2000000", { demo: true, dev: false }, real)).toBe(1_000_000);
    expect(clockOffset("?now=2000000", { demo: false, dev: true }, real)).toBe(1_000_000);
  });
  it("値がおかしければずらさない", () => {
    expect(clockOffset("?now=abc", { demo: true, dev: false }, real)).toBe(0);
    expect(clockOffset("?now=-5", { demo: true, dev: false }, real)).toBe(0);
  });
});

describe("ほかのサイトの枠の中", () => {
  it("枠の中なら true（リンクの中身を受け取らない）", () => {
    const self = {};
    expect(isFramed({ top: self, self })).toBe(false);
    expect(isFramed({ top: {}, self })).toBe(true);
  });
  it("top を読めないときも枠の中として扱う", () => {
    const win = {
      self: {},
      get top(): unknown {
        throw new Error("blocked");
      },
    };
    expect(isFramed(win)).toBe(true);
  });
});

describe("Service Worker の事前キャッシュ", () => {
  it("HTTP キャッシュを通さず（cache: reload）に取る", async () => {
    const source = readFileSync(join(root, "src", "sw.js"), "utf8")
      .replace("__VERSION__", JSON.stringify("ichimon-test"))
      .replace("__PRECACHE__", JSON.stringify(["./", "index.html", "data/index.json"]));
    const handlers: Record<string, (e: unknown) => void> = {};
    const added: Request[] = [];
    const waits: Promise<unknown>[] = [];
    const self = {
      registration: { scope: "https://example.github.io/ichimon-real/" },
      location: { origin: "https://example.github.io" },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        handlers[type] = fn;
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    };
    const caches = {
      open: async () => ({
        addAll: async (reqs: Request[]) => {
          added.push(...reqs);
        },
      }),
    };
    vm.runInNewContext(source, { self, caches, Request, URL, Promise, fetch: () => Promise.reject() });
    handlers.install?.({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(added).toHaveLength(3);
    for (const r of added) expect(r.cache).toBe("reload");
    expect(added.map((r) => r.url)).toContain("https://example.github.io/ichimon-real/data/index.json");
  });
});

describe("合図の音と振動", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("設定で切ったものは鳴らさない", () => {
    const vibrate = vi.fn();
    const ctor = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("AudioContext", ctor);
    buzz({ sound: false, vibrate: false });
    expect(vibrate).not.toHaveBeenCalled();
    expect(ctor).not.toHaveBeenCalled();
  });
  it("振動だけオンなら振動だけ", () => {
    const vibrate = vi.fn();
    const ctor = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("AudioContext", ctor);
    buzz({ sound: false, vibrate: true });
    expect(vibrate).toHaveBeenCalledOnce();
    expect(ctor).not.toHaveBeenCalled();
  });
  it("振動に対応していない端末（iPhone のブラウザ）でも落ちない", () => {
    vi.stubGlobal("navigator", {});
    expect(() => buzz({ sound: false, vibrate: true })).not.toThrow();
  });
});

describe("見た目の決まり（アクセシビリティ）", () => {
  const css = readFileSync(join(root, "src", "style.css"), "utf8");
  const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  const token = (name: string) => {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(rootBlock);
    if (!m?.[1]) throw new Error(`--${name} がない`);
    return m[1];
  };
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as [
      number,
      number,
      number,
    ];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };

  it("文字は 12px より小さくしない", () => {
    const sizes = [...css.matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  it("文字と背景の明るさの差が 4.5:1 以上（明るい表示）", () => {
    expect(contrast("#ffffff", token("signal"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("guide"), token("sheet"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("guide"), token("paper"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("pencil"), token("paper"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("late"), token("late-wash"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("ok"), token("ok-wash"))).toBeGreaterThanOrEqual(4.5);
  });

  it("白い文字を載せる赤い面は、暗い表示でも同じ色（--signal）を使う", () => {
    for (const sel of [".bar-now {", ".btn.signal {", ".signal-overlay {"]) {
      const block = css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
      expect(block).toContain("var(--signal)");
    }
  });
});
