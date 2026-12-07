# AI エージェント向けの作業メモ

## これは何か

1 日 1 回、ランダムな時刻の「今だ！」で資格の問題を 1 問だけ解くスマホ向け PWA。TypeScript + Vite（フレームワークなし）。サーバーなし、記録は localStorage だけ。GitHub Pages に静的に出す。

## 構成

- `src/lib/` … 画面に依存しない処理。**テストはここを対象にする**
  - `schedule.ts` … 合図の時刻（合言葉＋日付の決まった乱数）・その日の 1 問・定刻／遅刻・画面の状態（waiting / now / late / answered）
  - `stats.ts` … 出席・連続日数・正答率・苦手分野・「苦手からもう 1 問」・友達の結果をぼかすか
  - `share.ts` … 結果リンク（`#f=`）と招待リンク（`#join=`）の読み書き。**受け取った値の検査はここ**
  - `storage.ts` … localStorage の読み書きと保存データの検査、書き出し／読み込み
  - `ics.ts`、`rich.ts`（`**太字**` だけ読む）、`day.ts`、`rng.ts`、`types.ts`
- `src/app.ts` … 状態と操作（ブラウザに頼る部分は `AppDeps` で渡す。`tests/app.test.ts` が App を直接動かす）。合図が来たら、その日の合図の時刻と 1 問を `ichimon.shown.v1` に固定する。`src/views.ts` … 4 つの画面。`src/main.ts` … 起動、250ms ごとの見張り（合図の演出・通知・バッジ）
- `src/ui/` … `dom.ts`（要素づくり。文字は textContent）、`signal.ts`（演出・通知・振動・音）、`card.ts`（結果カード canvas）、`qr.ts`
- `src/sw.js` … Service Worker の元。`vite.config.ts` のプラグインがファイル一覧と版を埋め込んで `dist/sw.js` にする
- `src/demo.ts` … `?demo=1` の架空の記録（保存しない）
- `public/data/` … 取り込んだ問題（`npm run import-questions` で作る。手で直さない）
- `scripts/` … 問題の取り込み、スクリーンショット、e2e、アイコン、確認用の静的サーバー
- `docs/` … スクリーンショット、Web Push の設計メモ（未実装）

## 確認コマンド

```bash
npm ci
npm run lint && npm run typecheck && npm test && npm run build
npm run e2e          # 通しの確認（ビルドのあと。CHROME_PATH か npx playwright-core install chromium）
# 任意（CHROME_PATH が要る）: npm run screenshot
```

CI（`.github/workflows/ci.yml`）は Ubuntu と Windows で lint・型・テスト・ビルド、Ubuntu で通しの確認（e2e）。`pages.yml` は main への push で GitHub Pages に出す。Actions は SHA 固定。

## やってはいけないこと

- 記録・回答・合言葉を端末の外に送る処理を足す。CSP（`default-src 'self'`）を緩める
- 実行時に他のリポジトリや CDN から問題・スクリプト・フォントを読む
- 従量課金の API（OpenAI / Anthropic / Gemini など）を組み込む。サーバーからの Web Push を無断で足す（足すなら `docs/push-design.md` を読んでから相談）
- `innerHTML` や `style` 属性の文字列で値を画面に入れる（`h()` と `el.style.xxx` を使う）
- 受け取ったリンク・読み込んだ JSON を検査せずに使う。友達の結果の正誤をリンクの値のまま信じる（`verifyResult` を通す）
- `?now=` を本番で効かせる（`src/lib/env.ts` の `clockOffset`）。その日の固定（`App.syncLock`・`ichimon.shown.v1`）を外す・設定の変更で今日の合図や問題が変わるようにする
- `signalMinutes` / `dailyQuestionId` の計算を変える（変えると友達どうしで時刻や問題がずれる。変えるなら版を上げて理由を書く）
- `public/data/` を手で直す、出典の版を固定せずに取り込む
- 実在の人・会社のデータをサンプルやテストに入れる。`.env` をコミットする
