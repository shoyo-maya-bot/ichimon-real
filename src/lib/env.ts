// 実行環境についての小さな判断（テストしやすいように画面から切り離す）

/**
 * ?now=<ミリ秒> で画面の時計をずらすのは、お試し表示（?demo=1）と開発サーバーのときだけ。
 * 本番で効くと、先の日付で答えた記録が端末に保存されてしまう。
 */
export function clockOffset(search: string, opts: { demo: boolean; dev: boolean }, realNow: number): number {
  if (!opts.demo && !opts.dev) return 0;
  const value = Number(new URLSearchParams(search).get("now"));
  return Number.isFinite(value) && value > 0 ? value - realNow : 0;
}

/**
 * ほかのサイトの枠（iframe）の中で開かれているか。
 * 枠の中ではリンクの # 以降（友達の結果・招待）を受け取らない（meta の CSP では frame-ancestors が効かないため）。
 */
export function isFramed(win: { top: unknown; self: unknown }): boolean {
  try {
    return win.top !== win.self;
  } catch {
    return true;
  }
}
