// 小さな DOM の道具。文字はいつも textContent で入れる（HTML として解釈しない）
import { richTokens } from "../lib/rich";

type Child = Node | string | number | false | null | undefined;
type Attrs = Record<string, string | number | boolean | undefined | ((e: Event) => void)>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === false) continue;
      if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
      else if (k === "class") el.className = String(v);
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: (Child | Child[])[]): void {
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
}

/** **太字** と改行だけを生かして文を入れる */
export function rich(text: string, tag: "p" | "div" | "span" = "p", cls?: string): HTMLElement {
  const el = h(tag, cls ? { class: cls } : null);
  for (const t of richTokens(text)) {
    el.appendChild(t.bold ? h("strong", null, t.text) : document.createTextNode(t.text));
  }
  return el;
}

/** 画面の下に短い知らせを出す */
export function toast(message: string): void {
  const old = document.querySelector(".toast");
  old?.remove();
  const el = h("div", { class: "toast", role: "status" }, message);
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("out"), 2600);
  setTimeout(() => el.remove(), 3200);
}

export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const CHOICE_LABELS = ["ア", "イ", "ウ", "エ", "オ", "カ"];

export function labelsOf(nums: readonly number[]): string {
  return nums.map((n) => CHOICE_LABELS[n] ?? String(n + 1)).join("・");
}

export function percent(v: number | null): string {
  return v === null ? "—" : `${Math.round(v * 100)}%`;
}
