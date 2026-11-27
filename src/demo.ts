// ?demo=1 のときの架空の記録（スクリーンショット・お試し用）。端末には保存しない
import { addDays, type DayKey, dayKey } from "./lib/day";
import { seededRandom } from "./lib/rng";
import { dailyQuestionId, judgeTiming, signalAt } from "./lib/schedule";
import type { AnswerRecord, FriendResult, Question, Settings } from "./lib/types";

export const DEMO_GROUP = "demo42";

export function demoData(now: number, cert: string, questions: Question[]) {
  const today = dayKey(new Date(now));
  const random = seededRandom(20261127);
  const settings: Settings = {
    cert,
    nickname: "みお",
    group: DEMO_GROUP,
    windowStart: 9 * 60,
    windowEnd: 21 * 60,
    installedAt: new Date(`${addDays(today, -41)}T08:00:00`).getTime(),
    firstDay: addDays(today, -41),
    deviceId: "demodevice",
    sound: true,
    vibrate: true,
  };
  const ids = questions.map((q) => q.id);
  const byId = new Map(questions.map((q) => [q.id, q]));
  const w = { start: settings.windowStart, end: settings.windowEnd };
  const records: AnswerRecord[] = [];
  for (let i = 41; i >= 1; i--) {
    const day: DayKey = addDays(today, -i);
    const r = random();
    // 直近 9 日は休まず続いている。それより前は時々休む
    if (i > 9 && r < 0.12) continue;
    const signal = signalAt(DEMO_GROUP, day, w);
    const late = r > 0.8;
    const answeredAt = signal.getTime() + (late ? 20 + Math.floor(random() * 90) : Math.floor(random() * 9)) * 60_000;
    const qid = dailyQuestionId(DEMO_GROUP, cert, day, ids);
    const q = byId.get(qid) as Question;
    // 最初の分野は苦手、それ以外はそこそこ
    const correct = random() < (q.domain === "d1" ? 0.4 : 0.78);
    const chosen = correct ? q.answer : [(q.answer[0] ?? 0) === 0 ? 1 : 0];
    const t = judgeTiming(signal, answeredAt) ?? { status: "ontime" as const, minutesAfter: 0 };
    records.push({
      kind: "daily",
      day,
      cert,
      qid,
      domain: q.domain,
      chosen,
      correct,
      status: t.status,
      minutesAfter: t.minutesAfter,
      seconds: 20 + Math.floor(random() * 70),
      answeredAt,
    });
  }
  const todayQid = dailyQuestionId(DEMO_GROUP, cert, today, ids);
  const todayQ = byId.get(todayQid) as Question;
  const wrong = [(todayQ.answer[0] ?? 0) === 0 ? 1 : 0];
  const friends: FriendResult[] = [
    {
      nickname: "そら",
      from: "demosora01",
      cert,
      day: today,
      qid: todayQid,
      chosen: todayQ.answer,
      correct: true,
      status: "ontime",
      minutesAfter: 1,
      seconds: 34,
      streak: 23,
      receivedAt: now - 60_000,
    },
    {
      nickname: "こはる",
      from: "demokoharu",
      cert,
      day: today,
      qid: todayQid,
      chosen: wrong,
      correct: false,
      status: "late",
      minutesAfter: 26,
      seconds: 51,
      streak: 4,
      receivedAt: now - 120_000,
    },
    {
      nickname: "りく",
      from: "demoriku01",
      cert: "ap",
      day: addDays(today, -1),
      qid: "ap-001",
      chosen: [0],
      correct: true,
      status: "ontime",
      minutesAfter: 6,
      seconds: 72,
      streak: 11,
      receivedAt: now - 86_400_000,
    },
  ];
  return { settings, records, friends };
}
