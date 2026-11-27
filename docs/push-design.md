# 設計メモ: サーバーからの Web Push（任意の拡張・未実装）

このアプリは GitHub Pages の静的ホスティングだけで動かすため、サーバーからの Web Push は使っていません。
「アプリを完全に閉じていても、合図の時刻に確実に通知したい」を満たすには、どこかで時刻を見張って Push を送るサーバーが要ります。
ここには、もし足すならどう作るかだけを書きます。

## いまの合図の届き方（実装済み）

| 方法 | 届く場面 | 届かない場面 |
|---|---|---|
| 画面の演出（3・2・1 → 今だ！） | アプリを表示しているとき | 裏に回した・閉じた |
| 端末の通知（`showNotification`） | アプリを開いていて、裏に回っている間（ブラウザが止めていなければ） | 閉じた・OS がページを止めた |
| カレンダー（.ics） | いつでも（カレンダーアプリが通知する） | 時刻が先に分かってしまう |
| アイコンのバッジ（Badging API） | ホーム画面に追加した対応端末 | 未対応の端末 |

## Push を足すときの形

```mermaid
sequenceDiagram
  participant App as アプリ（PWA）
  participant Worker as 小さな見張り役（例: Cloudflare Workers の Cron）
  participant PushSvc as ブラウザの Push サービス
  App->>App: pushManager.subscribe（VAPID 公開鍵）
  App->>Worker: 購読情報・合言葉のハッシュ・時間帯・タイムゾーン
  Worker->>Worker: 毎分、合図の時刻になった購読を探す（signalMinutes と同じ計算）
  Worker->>PushSvc: Web Push（本文は「今だ！」だけ）
  PushSvc->>App: Service Worker の push イベント → showNotification
```

- 合図の時刻は `src/lib/schedule.ts` の `signalMinutes` をそのまま使えば、端末とサーバーで同じになる。
- サーバーに送るのは購読情報と「合言葉のハッシュ・時間帯・タイムゾーン」だけ。回答や記録は送らない。
- VAPID の秘密鍵はサーバーの秘密情報（`.env`）に置く。リポジトリには入れない。
- 無料枠の範囲で動くか（1 分ごとの Cron・購読の保存）を確かめてから入れる。超えるなら入れない。

## 入れていない理由

- サーバーを持つと、購読情報（端末を特定できる値）を預かることになり、「記録は端末の中だけ」という約束が弱くなる。
- 運用（鍵の管理・止まったときの対応・費用）が増える。
- iPhone はホーム画面に追加した Web アプリでしか Web Push を受け取れず、結局「追加してもらう」手間は残る。

## ほかに調べたもの

- Notification Triggers（時刻を指定して通知を予約する API）は、Chrome で試験提供されたあと標準になっておらず、使える前提にできない。
- Periodic Background Sync は、いつ動かすかをブラウザが決める（対応も Chromium 系でホーム画面に追加したときだけ）ので、「合図の時刻ちょうど」には使えない。
