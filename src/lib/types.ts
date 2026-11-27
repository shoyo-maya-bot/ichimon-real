import type { DayKey } from "./day";

export interface Question {
  id: string;
  domain: string;
  q: string;
  choices: string[];
  answer: number[];
  exp: string;
}

export interface CertInfo {
  id: string;
  name: string;
  short: string;
  code: string;
  tagline: string;
  domains: { id: string; name: string }[];
  count: number;
}

export interface DataIndex {
  source: { repo: string; commit: string; license: string };
  certs: CertInfo[];
}

/** 1 回の回答の記録 */
export interface AnswerRecord {
  /** daily = その日の 1 問、extra = 「苦手からもう 1 問」 */
  kind: "daily" | "extra";
  day: DayKey;
  cert: string;
  qid: string;
  domain: string;
  chosen: number[];
  correct: boolean;
  /** daily のときだけ意味がある */
  status: "ontime" | "late";
  minutesAfter: number;
  /** 問題を開いてから答えるまでの秒数 */
  seconds: number;
  answeredAt: number;
  /** その日の 1 問を決めた合言葉の目印（合言葉のハッシュ）。友達の側で問題を照らし合わせるのに使う */
  tag?: string;
}

export interface Settings {
  cert: string;
  nickname: string;
  /** 合言葉。同じ合言葉・時間帯の友達とは合図の時刻と問題がそろう */
  group: string;
  windowStart: number;
  windowEnd: number;
  /** 使い始めた時刻（ミリ秒） */
  installedAt: number;
  /** 使い始めた日。これより前の日は欠席にしない */
  firstDay: DayKey;
  /** 端末ごとのランダムな ID（友達の画面で、名前が同じ人の結果を分けるため） */
  deviceId: string;
  /** 合図のときに音を鳴らすか */
  sound: boolean;
  /** 合図のときに振動させるか（iPhone のブラウザは振動に対応していない） */
  vibrate: boolean;
}

/**
 * その日の合図の時刻と 1 問を、合図が来た時点で固定したもの。
 * これがあるあいだは、設定を変えても今日の時刻と問題は変わらない。
 */
export interface DayLock {
  day: DayKey;
  signalAt: number;
  cert?: string;
  qid?: string;
  tag?: string;
  /** 問題を最初に表示した時刻（答えるまでの秒数に使う） */
  shownAt?: number;
}

/** 友達から受け取った結果（共有リンクの中身） */
export interface FriendResult {
  nickname: string;
  /** 送った人の端末の ID。古いリンク（v1）から受け取ったものは空 */
  from: string;
  cert: string;
  day: DayKey;
  qid: string;
  chosen: number[];
  correct: boolean;
  status: "ontime" | "late";
  minutesAfter: number;
  seconds: number;
  streak: number;
  receivedAt: number;
}
