# 開発の手引き

## 準備

Node.js 22 以上が必要です。

```bash
npm ci
```

依存を足す・上げるときは、版を固定して `package-lock.json` も一緒にコミットしてください。npm 10 の `npm install` が依存の解決で止まる場合は `npx npm@11 install` で入れたあと、`npm install --package-lock-only` をもう一度 npm 10 で実行して、CI（Node 22 の npm 10）の `npm ci` が通る lock にしてください。

## 手元での確認（変更を出す前に全部通す）

```bash
npm run lint       # Biome（書式と lint）。直せるものは npm run format で直る
npm run typecheck  # TypeScript
npm test           # Vitest（日本時間に固定して動く。ネットワーク不要）
npm run build      # dist/ に公開用のファイル（sw.js もここで作られる）
```

画面を変えたときは `npm run dev` で開き、URL に `?demo=1` を付けて架空の記録で確かめてください。`&now=<ミリ秒>` で画面の時計をずらせます（合図の前後を見るとき）。`now` はお試し表示と開発サーバーだけで効き、公開用のビルドでは無視します。e2e は Playwright の `clock` でブラウザの時計そのものをずらしています。

## 任意の確認（本物のブラウザ）

`.env.example` を `.env` にコピーし、`CHROME_PATH` に Chrome か Chromium の場所を書きます。

```bash
npm run build
npm run e2e         # 答える → 保存 → 友達の結果のぼかし → .ics → オフライン を通しで確かめる
npm run screenshot  # docs/ のスクリーンショットを撮り直す（README の画像）
npm run icons       # public/icons/*.svg から PNG のアイコンを作り直す
```

## 問題データ

`public/data/` は `npm run import-questions` で作ったものです。手で直さず、出典のリポジトリを直してから、`scripts/import-questions.mjs` の `SOURCE_COMMIT` を新しい版にして取り込み直してください。取り込んだら `npm test`（データの形の検査）を通します。

## 決まりごと

- 記録を端末の外に送る処理は入れない（分析・エラー送信も含む）。CSP（`vite.config.ts`）を緩めない。
- 従量課金の API や外部サーバーに頼る機能は入れない。
- 画面に入れる文字は `textContent`（`src/ui/dom.ts` の `h` と `rich`）で入れる。`innerHTML` は使わない。
- リンクで受け取った値・保存されていた値は、`src/lib/share.ts` と `src/lib/storage.ts` の検査を通してから使う。
- サンプルやテストのデータは架空のものだけにする（URL は `example.github.io` などの例示用）。
