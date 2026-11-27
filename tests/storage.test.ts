import { describe, expect, it } from "vitest";
import {
  brokenKey,
  cleanSettings,
  defaultSettings,
  describeImport,
  KEYS,
  MAX_HISTORY_DAYS,
  memoryKeyValue,
  Repo,
  readBackup,
} from "../src/lib/storage";

const NOW = Date.UTC(2026, 10, 27, 3); // 2026-11-27 12:00 JST
const fallback = defaultSettings(NOW, "saa", () => 0.5);

describe("端末の中の保存", () => {
  it("初めてなら既定値、保存したら読み戻せる", () => {
    const repo = new Repo(memoryKeyValue());
    const first = repo.loadSettings(fallback, NOW);
    expect(first.isNew).toBe(true);
    expect(first.settings.firstDay).toBe("2026-11-27");
    expect(first.settings.group).toMatch(/^[a-z2-9]{6}$/);
    expect(first.settings.deviceId).toMatch(/^[a-z2-9]{10}$/);
    expect(first.settings).toMatchObject({ sound: true, vibrate: true });
    repo.saveSettings({ ...first.settings, nickname: "ゆず", sound: false });
    expect(repo.loadSettings(fallback, NOW)).toMatchObject({
      isNew: false,
      settings: { nickname: "ゆず", sound: false },
    });
    expect(repo.problems).toEqual([]);
  });

  it("設定の JSON が壊れていたら、元の文字を退避して知らせる（黙って上書きしない）", () => {
    const kv = memoryKeyValue({ [KEYS.settings]: "{oops" });
    const repo = new Repo(kv);
    const r = repo.loadSettings(fallback, NOW);
    expect(r.settings).toEqual(fallback);
    expect(r.isNew).toBe(true);
    expect(kv.getItem(brokenKey(KEYS.settings))).toBe("{oops");
    expect(repo.problems[0]).toMatch(/設定/);
  });

  it("記録が壊れていたら、元の文字を退避して知らせる", () => {
    const raw = JSON.stringify([{ kind: "daily" }, 3, null]);
    const kv = memoryKeyValue({ [KEYS.records]: raw, [KEYS.friends]: "not json" });
    const repo = new Repo(kv);
    expect(repo.loadRecords()).toEqual([]);
    expect(repo.loadFriends()).toEqual([]);
    expect(kv.getItem(brokenKey(KEYS.records))).toBe(raw);
    expect(kv.getItem(brokenKey(KEYS.friends))).toBe("not json");
    expect(repo.problems).toHaveLength(2);
  });

  it("書き込めない環境でも落ちず、失敗を返す", () => {
    const repo = new Repo({
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    });
    expect(repo.saveRecords([])).toBe(false);
    expect(repo.saveLock({ day: "2026-11-27", signalAt: 1 })).toBe(false);
  });

  it("その日の固定は日付が合うときだけ読む", () => {
    const repo = new Repo(memoryKeyValue());
    repo.saveLock({ day: "2026-11-27", signalAt: 100, cert: "saa", qid: "saa-001", shownAt: 120 });
    expect(repo.loadLock("2026-11-27")).toMatchObject({ qid: "saa-001", shownAt: 120 });
    expect(repo.loadLock("2026-11-28")).toBeUndefined();
  });

  it("読み込んだ友達の名前から見えない文字を除く", () => {
    const friend = {
      nickname: "ゆ\u200bず\u202e",
      cert: "saa",
      day: "2026-11-27",
      qid: "saa-001",
      chosen: [0],
      correct: true,
      status: "ontime",
      minutesAfter: 1,
      seconds: 3,
      streak: 1,
      receivedAt: 1,
    };
    const repo = new Repo(memoryKeyValue({ [KEYS.friends]: JSON.stringify([friend]) }));
    expect(repo.loadFriends()[0]).toMatchObject({ nickname: "ゆず", from: "" });
  });
});

describe("設定の検査", () => {
  it("未来の使い始めの時刻・日は今に切り詰める", () => {
    const s = cleanSettings({ installedAt: 4102444800000, firstDay: "2100-01-01" }, fallback, NOW);
    expect(s.installedAt).toBe(NOW);
    expect(s.firstDay).toBe("2026-11-27");
  });
  it("古すぎる使い始めの日は下限に切り詰める（出席簿の計算が重くならない）", () => {
    const s = cleanSettings({ firstDay: "1026-01-01", installedAt: 0 }, fallback, NOW);
    expect(s.firstDay > "2016-01-01").toBe(true);
    expect(NOW - s.installedAt).toBeLessThanOrEqual(MAX_HISTORY_DAYS * 86_400_000);
  });
  it("合言葉と名前から見えない文字を除く", () => {
    const s = cleanSettings({ group: "ab\u200bc\u202ed", nickname: "み\u2066お" }, fallback, NOW);
    expect(s.group).toBe("abcd");
    expect(s.nickname).toBe("みお");
  });
});

describe("書き出しと読み込み", () => {
  const good = {
    kind: "daily",
    day: "2026-11-26",
    cert: "saa",
    qid: "saa-001",
    domain: "d1",
    chosen: [2],
    correct: true,
    status: "ontime",
    minutesAfter: 3,
    seconds: 41,
    answeredAt: 1,
  };
  it("形の違う記録は捨てる", () => {
    const text = JSON.stringify({
      app: "ichimon-real",
      version: 1,
      settings: { cert: "ap" },
      records: [good, { ...good, chosen: "0" }, { ...good, chosen: [7] }],
      friends: [{}],
    });
    const b = readBackup(text, fallback, NOW);
    expect(b?.records).toHaveLength(1);
    expect(b?.friends).toHaveLength(0);
    expect(b?.settings.cert).toBe("ap");
    expect(readBackup("[]", fallback, NOW)).toBeUndefined();
    expect(readBackup('{"app":"other","version":1}', fallback, NOW)).toBeUndefined();
  });
  it("読み込む前の確認文に、置き換わる件数が出る", () => {
    const b = readBackup(
      JSON.stringify({ app: "ichimon-real", version: 1, settings: {}, records: [good], friends: [] }),
      fallback,
      NOW,
    );
    expect(b).toBeDefined();
    const text = describeImport(b as NonNullable<typeof b>, { records: 12, friends: 3 });
    expect(text).toContain("12 件");
    expect(text).toContain("読み込む記録 1 件");
  });
});
