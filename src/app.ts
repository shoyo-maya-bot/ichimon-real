// アプリの状態と操作（画面の描き方は views.ts）。ブラウザに頼る部分は AppDeps で外から渡す（テストのため）
import { demoData } from "./demo";
import { addDays, type DayKey, dayKey } from "./lib/day";
import { buildIcs } from "./lib/ics";
import { hashString } from "./lib/rng";
import {
  dailyQuestionId,
  effectiveSignalAt,
  groupTag,
  isCorrect,
  judgeTiming,
  normalizeWindow,
  type Phase,
  phaseOf,
  type SignalWindow,
  signalAt,
} from "./lib/schedule";
import { encodeInvite, encodeResult, type Incoming, mergeFriend, type SharedResult, verifyResult } from "./lib/share";
import { attendance, pickExtraQuestion, streaks } from "./lib/stats";
import { defaultSettings, type KeyValue, Repo } from "./lib/storage";
import type { AnswerRecord, CertInfo, DataIndex, DayLock, FriendResult, Question, Settings } from "./lib/types";

export type Tab = "today" | "records" | "friends" | "settings";

export interface ExtraState {
  question: Question;
  shownAt: number;
  result?: AnswerRecord;
}

export interface AppDeps {
  kv: KeyValue;
  /** 端末に残る保存先か（false = メモリだけ） */
  persistent: boolean;
  now: () => number;
  /** 資格ごとの問題を読む（ブラウザでは data/<id>.json を fetch） */
  fetchQuestions: (certId: string) => Promise<Question[]>;
  /** 共有リンクの土台になる URL（# より前） */
  baseUrl: () => string;
  demo?: boolean;
  random?: () => number;
}

export class App {
  tab: Tab = "today";
  settings!: Settings;
  records: AnswerRecord[] = [];
  friends: FriendResult[] = [];
  extra: ExtraState | null = null;
  readonly questions = new Map<string, Question[]>();
  readonly repo: Repo;
  readonly persistent: boolean;
  readonly demo: boolean;
  /** 招待リンクを開いたときの確認待ち */
  pendingInvite: Extract<Incoming, { kind: "invite" }>["invite"] | null = null;
  onChange: () => void = () => {};
  /** 保存の失敗などを画面で知らせる */
  onWarn: (message: string) => void = () => {};
  private lock: DayLock | undefined;
  private readonly random: () => number;

  constructor(
    readonly index: DataIndex,
    private readonly deps: AppDeps,
  ) {
    this.repo = new Repo(deps.kv);
    this.persistent = deps.persistent;
    this.demo = deps.demo ?? false;
    this.random = deps.random ?? Math.random;
  }

  now(): number {
    return this.deps.now();
  }
  today(): DayKey {
    return dayKey(new Date(this.now()));
  }

  async init(): Promise<void> {
    const firstCert = this.index.certs[0]?.id ?? "saa";
    const fallback = defaultSettings(this.now(), firstCert, this.random);
    const { settings, isNew } = this.repo.loadSettings(fallback, this.now());
    this.settings = this.index.certs.some((c) => c.id === settings.cert) ? settings : { ...settings, cert: firstCert };
    if (isNew) this.save(this.repo.saveSettings(this.settings));
    this.records = this.repo.loadRecords();
    this.friends = this.repo.loadFriends();
    if (this.demo) {
      const cert = this.index.certs.find((c) => c.id === "saa")?.id ?? firstCert;
      const qs = await this.loadQuestions(cert);
      const d = demoData(this.now(), cert, qs);
      this.settings = { ...d.settings, deviceId: this.settings.deviceId };
      this.records = d.records;
      this.friends = d.friends;
    }
    // 今の資格に加えて、今日答えた問題・今日固定した問題の資格も読む（途中で資格を変えても今日の画面が出るように）
    const today = this.today();
    this.lock = this.repo.loadLock(today);
    const certs = new Set([this.settings.cert]);
    const rec = this.todayRecord();
    if (rec) certs.add(rec.cert);
    if (this.lock?.cert) certs.add(this.lock.cert);
    for (const c of certs) {
      try {
        await this.loadQuestions(c);
      } catch {
        this.onWarn("問題を読み込めませんでした");
      }
    }
    for (const p of this.repo.problems) this.onWarn(p);
  }

  /** 保存に失敗したら知らせる */
  private save(ok: boolean): boolean {
    if (!ok) this.onWarn("保存できませんでした。空き容量やプライベートモードを確かめてください");
    return ok;
  }

  cert(id = this.settings.cert): CertInfo {
    return (this.index.certs.find((c) => c.id === id) ?? this.index.certs[0]) as CertInfo;
  }

  async loadQuestions(certId: string): Promise<Question[]> {
    const cached = this.questions.get(certId);
    if (cached) return cached;
    const qs = await this.deps.fetchQuestions(certId);
    this.questions.set(certId, qs);
    return qs;
  }

  window(): SignalWindow {
    return normalizeWindow({ start: this.settings.windowStart, end: this.settings.windowEnd });
  }

  /** 設定から計算した合図の時刻（固定前） */
  private computedSignal(day: DayKey): Date {
    return effectiveSignalAt(signalAt(this.settings.group, day, this.window()), this.settings.installedAt);
  }

  /**
   * 今日の合図が来ていたら、合図の時刻と 1 問をその日のあいだ固定する。
   * 合図のあとに合言葉・時間帯・資格を変えても、今日の時刻と問題は変わらない（引き直し・やり直しを防ぐ）。
   */
  private syncLock(): void {
    const day = this.today();
    if (this.lock && this.lock.day !== day) this.lock = undefined;
    if (!this.lock) {
      const stored = this.repo.loadLock(day);
      if (stored) this.lock = stored;
    }
    let changed = false;
    if (!this.lock) {
      const sig = this.computedSignal(day).getTime();
      if (sig > this.now()) return;
      this.lock = { day, signalAt: sig };
      changed = true;
    }
    if (!this.lock.qid) {
      const qs = this.questions.get(this.settings.cert);
      if (qs && qs.length > 0) {
        this.lock = {
          ...this.lock,
          cert: this.settings.cert,
          qid: dailyQuestionId(
            this.settings.group,
            this.settings.cert,
            day,
            qs.map((q) => q.id),
          ),
          tag: groupTag(this.settings.group),
        };
        changed = true;
      }
    }
    if (changed) this.save(this.repo.saveLock(this.lock));
  }

  signalFor(day: DayKey): Date {
    if (day === this.today()) this.syncLock();
    if (this.lock && this.lock.day === day) return new Date(this.lock.signalAt);
    return this.computedSignal(day);
  }

  todayRecord(): AnswerRecord | undefined {
    const today = this.today();
    return this.records.find((r) => r.kind === "daily" && r.day === today);
  }

  phase(): Phase {
    return phaseOf(this.now(), this.signalFor(this.today()), this.todayRecord() !== undefined);
  }

  /** 今日の 1 問の資格（固定していればその資格） */
  todayCert(): string {
    const rec = this.todayRecord();
    if (rec) return rec.cert;
    this.syncLock();
    return this.lock?.cert ?? this.settings.cert;
  }

  todayQuestion(): Question | undefined {
    const rec = this.todayRecord();
    if (rec) return this.questions.get(rec.cert)?.find((q) => q.id === rec.qid);
    this.syncLock();
    if (this.lock?.qid && this.lock.cert) {
      return this.questions.get(this.lock.cert)?.find((q) => q.id === this.lock?.qid);
    }
    const qs = this.questions.get(this.settings.cert) ?? [];
    if (qs.length === 0) return undefined;
    const id = dailyQuestionId(
      this.settings.group,
      this.settings.cert,
      this.today(),
      qs.map((q) => q.id),
    );
    return qs.find((q) => q.id === id);
  }

  /** 今日の 1 問を画面に出したことを記録する（答えるまでの秒数の起点） */
  markShown(): void {
    this.syncLock();
    if (this.lock && this.lock.shownAt === undefined) {
      this.lock = { ...this.lock, shownAt: this.now() };
      this.save(this.repo.saveLock(this.lock));
    }
  }

  streak(): { current: number; best: number } {
    return streaks(this.records, this.today());
  }

  /**
   * 今日の 1 問に答える。画面に出していた日付と問題（shown）が今と合わないとき、
   * 合図の前、すでに答えたあと、選んだ番号がおかしいときは断る（undefined）。
   */
  answerToday(chosen: number[], shown: { day: DayKey; qid: string }): AnswerRecord | undefined {
    const today = this.today();
    if (shown.day !== today || this.todayRecord()) return undefined;
    const phase = this.phase();
    if (phase !== "now" && phase !== "late") return undefined;
    const q = this.todayQuestion();
    if (!q || q.id !== shown.qid) return undefined;
    const picked = [...new Set(chosen)].sort((a, b) => a - b);
    if (picked.length === 0 || picked.some((n) => !Number.isInteger(n) || n < 0 || n >= q.choices.length)) {
      return undefined;
    }
    const now = this.now();
    const t = judgeTiming(this.signalFor(today), now);
    if (!t) return undefined;
    const shownAt = this.lock?.shownAt ?? now;
    const rec: AnswerRecord = {
      kind: "daily",
      day: today,
      cert: this.todayCert(),
      qid: q.id,
      domain: q.domain,
      chosen: picked,
      correct: isCorrect(q.answer, picked),
      status: t.status,
      minutesAfter: Math.min(t.minutesAfter, 1440),
      seconds: Math.min(86_400, Math.max(0, Math.round((now - shownAt) / 1000))),
      answeredAt: now,
      tag: this.lock?.tag ?? groupTag(this.settings.group),
    };
    this.records = [...this.records, rec];
    this.save(this.repo.saveRecords(this.records));
    // 記録が消されにくいように頼んでおく（ブラウザが断ることもある）
    if (typeof navigator !== "undefined") navigator.storage?.persist?.().catch(() => {});
    return rec;
  }

  startExtra(): boolean {
    const cert = this.cert();
    const qs = this.questions.get(cert.id) ?? [];
    const exclude = new Set<string>();
    // 今日の 1 問（まだ答えていなければ）は練習に出さない
    if (!this.todayRecord()) {
      const tq = this.todayQuestion();
      if (tq) exclude.add(tq.id);
    }
    const q = pickExtraQuestion(qs, this.records, cert.id, cert.domains, this.random, exclude);
    if (!q) return false;
    this.extra = { question: q, shownAt: this.now() };
    return true;
  }

  answerExtra(chosen: number[]): void {
    if (!this.extra || this.extra.result) return;
    const q = this.extra.question;
    const picked = [...new Set(chosen)].sort((a, b) => a - b);
    if (picked.length === 0 || picked.some((n) => n < 0 || n >= q.choices.length)) return;
    const now = this.now();
    const rec: AnswerRecord = {
      kind: "extra",
      day: this.today(),
      cert: this.settings.cert,
      qid: q.id,
      domain: q.domain,
      chosen: picked,
      correct: isCorrect(q.answer, picked),
      status: "ontime",
      minutesAfter: 0,
      seconds: Math.min(86_400, Math.max(0, Math.round((now - this.extra.shownAt) / 1000))),
      answeredAt: now,
    };
    this.extra.result = rec;
    this.records = [...this.records, rec];
    this.save(this.repo.saveRecords(this.records));
  }

  marks(days = 14) {
    const today = this.today();
    const from = addDays(today, -(days - 1));
    const all = attendance(this.records, this.settings.firstDay, today);
    const map = new Map(all.map((a) => [a.day, a.mark]));
    return Array.from({ length: days }, (_, i) => {
      const day = addDays(from, i);
      return { day, mark: map.get(day) ?? ("absent" as const), before: day < this.settings.firstDay };
    });
  }

  baseUrl(): string {
    return this.deps.baseUrl();
  }

  shareUrl(rec: AnswerRecord): string {
    const r: SharedResult = {
      nickname: this.settings.nickname,
      from: this.settings.deviceId,
      cert: rec.cert,
      day: rec.day,
      qid: rec.qid,
      chosen: rec.chosen,
      correct: rec.correct,
      status: rec.status,
      minutesAfter: rec.minutesAfter,
      seconds: rec.seconds,
      streak: this.streak().current,
      groupTag: rec.tag ?? "",
    };
    return `${this.baseUrl()}#f=${encodeResult(r)}`;
  }

  inviteUrl(): string {
    return `${this.baseUrl()}#join=${encodeInvite({ group: this.settings.group, cert: this.settings.cert, window: this.window() })}`;
  }

  /**
   * リンクで受け取ったものを反映する。知らせる文を返す。
   * 結果は手元の問題で確かめ（正誤は計算し直す）、合わなければ受け取らない。
   */
  async receive(incoming: Incoming): Promise<string> {
    if (incoming.kind === "invite") {
      this.pendingInvite = incoming.invite;
      this.tab = "friends";
      return "招待を受け取りました";
    }
    const r = incoming.result;
    if (r.from && r.from === this.settings.deviceId) return "自分の結果のリンクです";
    let qs: Question[] = [];
    if (this.index.certs.some((c) => c.id === r.cert)) {
      try {
        qs = await this.loadQuestions(r.cert);
      } catch {
        return "問題を読み込めないので、結果を確かめられませんでした";
      }
    }
    const myTag = groupTag(this.settings.group);
    const expectedQid =
      qs.length > 0 && r.groupTag === myTag
        ? dailyQuestionId(
            this.settings.group,
            r.cert,
            r.day,
            qs.map((q) => q.id),
          )
        : undefined;
    const checked = verifyResult(
      r,
      qs.find((q) => q.id === r.qid),
      { myGroupTag: myTag, expectedQid },
    );
    if (!checked.ok) return `受け取れませんでした: ${checked.reason}`;
    const f: FriendResult = { ...checked.result, receivedAt: this.now() };
    this.friends = mergeFriend(this.friends, f);
    this.save(this.repo.saveFriends(this.friends));
    this.tab = "friends";
    return `${f.nickname}さんの結果を受け取りました`;
  }

  acceptInvite(): void {
    const inv = this.pendingInvite;
    if (!inv) return;
    const cert = this.index.certs.some((c) => c.id === inv.cert) ? inv.cert : this.settings.cert;
    this.updateSettings({ group: inv.group, cert, windowStart: inv.window.start, windowEnd: inv.window.end });
    this.pendingInvite = null;
  }

  updateSettings(patch: Partial<Settings>): void {
    // 今日の合図が来ていれば、変える前の設定で今日を固定しておく
    this.syncLock();
    this.settings = { ...this.settings, ...patch };
    this.save(this.repo.saveSettings(this.settings));
    this.extra = null;
    if (patch.cert)
      this.loadQuestions(patch.cert).then(
        () => this.onChange(),
        () => this.onChange(),
      );
    this.onChange();
  }

  ics(days = 30): string {
    const today = this.today();
    return buildIcs({
      from: today,
      days,
      signalFor: (d) => this.signalFor(d),
      appUrl: this.baseUrl(),
      uidSeed: hashString(
        `uid|${this.settings.group}|${this.settings.windowStart}|${this.settings.windowEnd}`,
      ).toString(36),
      now: new Date(this.now()),
    });
  }

  replaceAll(s: Settings, records: AnswerRecord[], friends: FriendResult[]): boolean {
    // 端末 ID はこの端末のものを使い続ける
    this.settings = { ...s, deviceId: this.settings.deviceId };
    this.records = records;
    this.friends = friends;
    const ok = [
      this.repo.saveSettings(this.settings),
      this.repo.saveRecords(records),
      this.repo.saveFriends(friends),
    ].every(Boolean);
    return this.save(ok);
  }

  clearAll(): void {
    this.repo.clearAll();
    this.lock = undefined;
    this.settings = defaultSettings(this.now(), this.index.certs[0]?.id ?? "saa", this.random);
    this.save(this.repo.saveSettings(this.settings));
    this.records = [];
    this.friends = [];
    this.extra = null;
  }
}
