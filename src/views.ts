// 画面（今日・記録・友達・設定）
import type { App } from "./app";
import { addDays, dayNumber, formatAfter, formatClock, formatDayJa, formatMinutes } from "./lib/day";
import { hashString } from "./lib/rng";
import { ANSWER_WINDOW_MIN, ANSWER_WINDOW_MS } from "./lib/schedule";
import { cleanGroup, cleanNickname, parseIncoming } from "./lib/share";
import { type Attendance, attendance, domainStats, isFriendHidden, summarize } from "./lib/stats";
import { describeImport, makeBackup, randomGroupCode, readBackup } from "./lib/storage";
import type { AnswerRecord, FriendResult, Question } from "./lib/types";
import { canvasToBlob, drawResultCard } from "./ui/card";
import { CHOICE_LABELS, download, h, labelsOf, percent, rich, toast } from "./ui/dom";
import { qrCanvas } from "./ui/qr";
import { askNotification, notificationState } from "./ui/signal";

// ───────── 共通 ─────────

const MARK_TEXT: Record<Attendance, string> = { ontime: "○", late: "△", absent: "／", today: "" };
const MARK_NAME: Record<Attendance, string> = { ontime: "定刻", late: "遅刻", absent: "欠席", today: "今日" };

function header(app: App): HTMLElement {
  const s = app.streak();
  return h(
    "header",
    { class: "top" },
    h(
      "div",
      null,
      h("div", { class: "top-date" }, formatDayJa(app.today())),
      h("div", { class: "top-cert" }, `${app.cert().short}（${app.cert().code}）`),
    ),
    h(
      "div",
      { class: "streak", "aria-label": `連続 ${s.current} 日` },
      h("b", null, s.current),
      h("span", null, "日連続"),
    ),
  );
}

function roll(app: App): HTMLElement {
  const today = app.today();
  const marks = app.marks(7);
  return h(
    "div",
    { class: "roll", role: "list", "aria-label": "直近 7 日の出席" },
    marks.map((m) => {
      const mark: Attendance = m.before ? "today" : m.mark;
      const label = m.before ? "使う前" : MARK_NAME[mark];
      const wd = formatDayJa(m.day).replace(/.*（(.)）/, "$1");
      return h(
        "div",
        { class: `roll-cell${m.day === today ? " is-today" : ""}`, role: "listitem", "aria-label": `${wd} ${label}` },
        h("span", { class: `mark mark-${mark}`, "aria-hidden": "true" }, m.before ? "" : MARK_TEXT[mark]),
        m.day === today ? "今日" : wd,
      );
    }),
  );
}

interface QuestionOpts {
  question: Question;
  certShort: string;
  domainName: string;
  selected: Set<number>;
  done?: AnswerRecord;
  onChange: () => void;
  onSubmit: () => void;
  submitLabel: string;
  submitClass?: string;
}

/** 答えたあと、正誤を色だけでなく記号と言葉でも示す */
function choiceFlag(
  done: AnswerRecord | undefined,
  answer: Set<number>,
  chosen: Set<number>,
  i: number,
): HTMLElement | null {
  if (!done) return null;
  if (answer.has(i)) {
    return h("span", { class: "choice-flag ok" }, chosen.has(i) ? "✓ 正解（あなたの答え）" : "✓ 正解");
  }
  if (chosen.has(i)) return h("span", { class: "choice-flag ng" }, "✗ あなたの答え（誤り）");
  return null;
}

function questionSheet(o: QuestionOpts): HTMLElement {
  const q = o.question;
  const multi = q.answer.length > 1;
  const done = o.done;
  const chosen = new Set(done ? done.chosen : o.selected);
  const answer = new Set(q.answer);
  const list = h(
    "ol",
    { class: "choices", "aria-label": multi ? `選択肢（${q.answer.length}つ選ぶ）` : "選択肢" },
    q.choices.map((text, i) => {
      const cls = ["choice"];
      if (done && answer.has(i)) cls.push("is-answer");
      if (done && chosen.has(i) && !answer.has(i)) cls.push("is-wrong");
      const btn = h(
        "button",
        {
          type: "button",
          class: cls.join(" "),
          "aria-pressed": chosen.has(i) ? "true" : "false",
          disabled: Boolean(done),
          onclick: () => {
            if (multi) {
              if (o.selected.has(i)) o.selected.delete(i);
              else if (o.selected.size < q.answer.length) o.selected.add(i);
            } else {
              o.selected.clear();
              o.selected.add(i);
            }
            o.onChange();
          },
        },
        h("span", { class: "bubble", "aria-hidden": "true" }, CHOICE_LABELS[i] ?? String(i + 1)),
        h(
          "span",
          null,
          h("span", { class: "sr-only" }, `${CHOICE_LABELS[i]}. `),
          text,
          choiceFlag(done, answer, chosen, i),
        ),
      );
      return h("li", null, btn);
    }),
  );
  const ready = o.selected.size === q.answer.length;
  return h(
    "section",
    { class: "sheet", "aria-label": "問題" },
    h("div", { class: "q-meta" }, h("span", null, o.certShort), h("span", null, o.domainName)),
    rich(q.q, "p", "q-text"),
    list,
    !done && multi ? h("p", { class: "hint" }, `${q.answer.length}つ選んでから答えてください`) : null,
    !done
      ? h(
          "div",
          { class: "actions" },
          h(
            "button",
            { type: "button", class: `btn wide ${o.submitClass ?? "primary"}`, disabled: !ready, onclick: o.onSubmit },
            o.submitLabel,
          ),
        )
      : null,
    done ? rich(q.exp, "div", "exp") : null,
  );
}

function verdict(rec: AnswerRecord, q: Question): HTMLElement {
  const stamp =
    rec.kind === "extra"
      ? h("div", { class: "stamp stamp-extra" }, h("span", null, "練習"))
      : rec.status === "ontime"
        ? h("div", { class: "stamp stamp-ontime" }, h("span", null, "定刻", h("small", null, "10分以内")))
        : h(
            "div",
            { class: "stamp stamp-late" },
            h("span", null, "遅刻", h("small", null, `${formatAfter(rec.minutesAfter)}後`)),
          );
  return h(
    "div",
    { class: "result-head" },
    stamp,
    h(
      "div",
      null,
      h("div", { class: `verdict ${rec.correct ? "ok" : "ng"}` }, rec.correct ? "正解" : "不正解"),
      h(
        "div",
        { class: "verdict-sub" },
        `あなた ${labelsOf(rec.chosen)} ／ 正解 ${labelsOf(q.answer)} ／ ${rec.seconds}秒`,
      ),
    ),
  );
}

function domainName(app: App, cert: string, id: string): string {
  return app.cert(cert).domains.find((d) => d.id === id)?.name ?? id;
}

let selection = new Set<number>();
let selectionFor = "";
function selectionOf(id: string): Set<number> {
  if (selectionFor !== id) {
    selection = new Set();
    selectionFor = id;
  }
  return selection;
}

// ───────── 今日 ─────────

export function viewToday(app: App, rerender: () => void): Node[] {
  const out: Node[] = [header(app), roll(app)];
  if (app.extra) {
    out.push(extraView(app, rerender));
    return out;
  }
  const phase = app.phase();
  const today = app.today();
  const signal = app.signalFor(today);
  const q = app.todayQuestion();
  const w = app.window();

  if (phase === "waiting") {
    out.push(
      h(
        "section",
        { class: "sheet plain wait" },
        h("div", { class: "wait-bell", "aria-hidden": "true" }, "?"),
        h("p", { class: "wait-title" }, "今日の合図はまだ"),
        h(
          "p",
          { class: "wait-range" },
          `${formatMinutes(w.start)}〜${formatMinutes(w.end)} のどこかで「今だ！」が来ます`,
        ),
        h("p", { class: "note" }, notifyLine()),
      ),
    );
    out.push(extraButton(app, rerender, "待つ間に、苦手から1問"));
    return out;
  }

  if (!q) {
    out.push(
      h(
        "section",
        { class: "sheet plain" },
        h("p", null, "問題を読み込めませんでした。通信を確かめて開き直してください。"),
      ),
    );
    return out;
  }

  if (phase === "now" || phase === "late") {
    app.markShown();
    const deadline = signal.getTime() + ANSWER_WINDOW_MS;
    out.push(
      phase === "now"
        ? h(
            "div",
            { class: "bar bar-now", role: "timer" },
            h("span", null, "今だ！ 残り"),
            h(
              "span",
              { class: "bar-clock", "data-tick": "remain", "data-deadline": deadline },
              remainText(deadline - app.now()),
            ),
          )
        : h(
            "div",
            { class: "bar bar-late" },
            h("span", null, `遅刻中（合図は ${formatClock(signal)}）`),
            h(
              "span",
              { class: "bar-clock", "data-tick": "after", "data-signal": signal.getTime() },
              afterText(app.now() - signal.getTime()),
            ),
          ),
    );
    if (phase === "now") {
      const bar = h("i", { "data-tick": "progress", "data-deadline": deadline });
      bar.style.transform = `scaleX(${Math.max(0, (deadline - app.now()) / ANSWER_WINDOW_MS)})`;
      out.push(h("div", { class: "progress", "aria-hidden": "true" }, bar));
    }
    const sel = selectionOf(`daily-${today}-${q.id}`);
    out.push(
      questionSheet({
        question: q,
        certShort: app.cert(app.todayCert()).short,
        domainName: domainName(app, app.todayCert(), q.domain),
        selected: sel,
        onChange: rerender,
        onSubmit: () => {
          if (!app.answerToday([...sel], { day: today, qid: q.id })) {
            toast("答えられませんでした。日付や状態が変わったので、画面を描き直します");
          }
          rerender();
          window.scrollTo({ top: 0 });
        },
        submitLabel: phase === "now" ? "これで答える" : "遅刻で答える",
        submitClass: phase === "now" ? "signal" : "primary",
      }),
    );
    if (phase === "late") {
      out.push(h("p", { class: "note" }, "合図から10分を過ぎると「遅刻」。今日のうちに答えれば連続日数は続きます。"));
    }
    return out;
  }

  // 答えた
  const rec = app.todayRecord() as AnswerRecord;
  const rq = q;
  const sheet = questionSheet({
    question: rq,
    certShort: app.cert(rec.cert).short,
    domainName: domainName(app, rec.cert, rq.domain),
    selected: new Set(rec.chosen),
    done: rec,
    onChange: () => {},
    onSubmit: () => {},
    submitLabel: "",
  });
  out.push(h("section", { class: "sheet plain" }, verdict(rec, rq)));
  out.push(sheet);
  out.push(shareSection(app, rec));
  out.push(friendsToday(app, rerender));
  out.push(extraButton(app, rerender, "苦手からもう1問"));
  return out;
}

function remainText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function afterText(ms: number): string {
  return `${formatAfter(ms / 60_000)}後`;
}

/** 1 秒ごとに数字だけ書き換える（画面全体は描き直さない） */
export function updateTicks(now: number): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-tick]")) {
    const kind = el.dataset.tick;
    if (kind === "remain") {
      const left = Number(el.dataset.deadline) - now;
      el.textContent = remainText(left);
      el.closest(".bar")?.classList.toggle("hurry", left < 60_000);
    } else if (kind === "after") {
      el.textContent = afterText(now - Number(el.dataset.signal));
    } else if (kind === "progress") {
      el.style.transform = `scaleX(${Math.max(0, (Number(el.dataset.deadline) - now) / ANSWER_WINDOW_MS)})`;
    }
  }
}

function notifyLine(): string {
  const st = notificationState();
  if (st === "granted")
    return "このアプリを開いている間は、合図を通知と音で知らせます。閉じているときに知りたいなら、設定からカレンダーに書き出してください。";
  if (st === "denied")
    return "通知はブロックされています。閉じているときの合図は、設定からカレンダーに書き出すと確実です。";
  return "設定で通知を許可すると、アプリを開いている間は合図を通知で知らせます。";
}

function extraButton(app: App, rerender: () => void, label: string): HTMLElement {
  return h(
    "div",
    { class: "actions" },
    h(
      "button",
      {
        type: "button",
        class: "btn wide",
        onclick: () => {
          if (app.startExtra()) {
            rerender();
            window.scrollTo({ top: 0 });
          } else toast("出せる問題がありません");
        },
      },
      label,
    ),
  );
}

function extraView(app: App, rerender: () => void): HTMLElement {
  const ex = app.extra;
  if (!ex) return h("div");
  const q = ex.question;
  const sel = selectionOf(`extra-${q.id}-${ex.shownAt}`);
  const box = h("div");
  box.appendChild(
    h(
      "div",
      { class: "bar bar-late" },
      h("span", null, "練習（連続日数には数えません）"),
      h(
        "button",
        {
          type: "button",
          class: "btn text",
          onclick: () => {
            app.extra = null;
            rerender();
          },
        },
        "やめる",
      ),
    ),
  );
  if (ex.result) box.appendChild(h("section", { class: "sheet plain" }, verdict(ex.result, q)));
  box.appendChild(
    questionSheet({
      question: q,
      certShort: app.cert().short,
      domainName: domainName(app, app.settings.cert, q.domain),
      selected: sel,
      done: ex.result,
      onChange: rerender,
      onSubmit: () => {
        app.answerExtra([...sel]);
        rerender();
      },
      submitLabel: "答える",
    }),
  );
  if (ex.result) {
    box.appendChild(
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn primary",
            onclick: () => {
              app.startExtra();
              rerender();
              window.scrollTo({ top: 0 });
            },
          },
          "もう1問",
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              app.extra = null;
              rerender();
            },
          },
          "終わる",
        ),
      ),
    );
  }
  return box;
}

// ───────── 共有 ─────────

async function shareOrCopy(url: string, title: string): Promise<void> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("リンクをコピーしました");
  } catch {
    showLinkDialog(url, title);
  }
}

function showLinkDialog(url: string, title: string, withQr = false): void {
  const dlg = h(
    "dialog",
    { "aria-label": title },
    h("h2", null, title),
    withQr ? qrCanvas(url) : null,
    h("div", { class: "field" }, h("textarea", { readonly: true, "aria-label": "リンク", rows: 3 }, url)),
    h(
      "p",
      { class: "note" },
      "相手のスマホのカメラで読み取るか、リンクを送ってください。ホーム画面に追加したアプリで受け取るときは、友達の画面の「受け取る」欄に貼り付けます。",
    ),
    h(
      "div",
      { class: "actions" },
      h("button", { type: "button", class: "btn primary", onclick: () => dlg.close() }, "閉じる"),
    ),
  );
  dlg.addEventListener("close", () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}

function shareSection(app: App, rec: AnswerRecord): HTMLElement {
  const canvas = h("canvas", { class: "card-preview", role: "img", "aria-label": "結果カード" });
  const marks = app.marks(14).map((m) => (m.before ? "absent" : m.mark));
  drawResultCard(canvas, {
    day: rec.day,
    certShort: app.cert(rec.cert).short,
    domainName: domainName(app, rec.cert, rec.domain),
    status: rec.status,
    minutesAfter: rec.minutesAfter,
    correct: rec.correct,
    seconds: rec.seconds,
    streak: app.streak().current,
    nickname: app.settings.nickname,
    marks,
  });
  const url = app.shareUrl(rec);
  const saveImage = async () => {
    const blob = await canvasToBlob(canvas);
    if (!blob) return toast("画像を作れませんでした");
    const file = new File([blob], `ichimon-${rec.day}.png`, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "今だ！一問" });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    download(file.name, blob);
  };
  return h(
    "section",
    { class: "sheet plain" },
    h("h2", null, "結果を友達に見せる"),
    h(
      "p",
      { class: "muted small" },
      "カードには問題と答えを載せません。リンクを受け取った友達は、自分が答えるまであなたの結果がぼかされます。",
    ),
    canvas,
    h(
      "div",
      { class: "actions" },
      h(
        "button",
        { type: "button", class: "btn primary", onclick: () => shareOrCopy(url, "今日の結果") },
        "結果のリンクを送る",
      ),
      h(
        "button",
        { type: "button", class: "btn", onclick: () => showLinkDialog(url, "今日の結果の QR", true) },
        "QR を出す",
      ),
      h("button", { type: "button", class: "btn", onclick: saveImage }, "画像を保存"),
    ),
    app.settings.nickname ? null : h("p", { class: "note" }, "設定で名前を決めると、友達の画面にその名前で出ます。"),
  );
}

// ───────── 友達 ─────────

const AVATAR_COLORS = ["#23252a", "#3a5a8c", "#17755f", "#8a4f9e", "#9a6312", "#b8243d"];

function friendItem(app: App, f: FriendResult, hidden: boolean): HTMLElement {
  const mine = app.todayRecord();
  const same = mine && mine.qid === f.qid && mine.cert === f.cert;
  const color = AVATAR_COLORS[hashString(f.nickname) % AVATAR_COLORS.length] as string;
  const avatar = h("div", { class: "avatar", "aria-hidden": "true" }, [...f.nickname][0] ?? "?");
  avatar.style.background = color;
  const cert = app.index.certs.find((c) => c.id === f.cert)?.short ?? f.cert;
  const detail = hidden
    ? "正解 ・ 00秒"
    : `${cert} ${f.correct ? "正解" : "不正解"}・${f.seconds}秒${same ? `・選んだのは ${labelsOf(f.chosen)}` : ""}・連続${f.streak}日`;
  return h(
    "li",
    {
      class: `friend${hidden ? " hidden" : ""}`,
      "aria-label": hidden ? `${f.nickname}さんの結果（答えると見られます）` : undefined,
    },
    avatar,
    h(
      "div",
      { class: "friend-body" },
      h(
        "div",
        { class: "friend-name" },
        f.nickname,
        !hidden && same ? h("span", { class: "same-q" }, "同じ問題") : null,
      ),
      h("div", { class: `friend-detail${hidden ? " blur" : ""}` }, detail),
    ),
    hidden
      ? h("div", { class: "friend-mark lock" }, "答えると", h("br"), "見られます")
      : h("div", { class: "friend-mark" }, f.status === "ontime" ? "定刻" : `遅刻 ${formatAfter(f.minutesAfter)}`),
  );
}

function friendsToday(app: App, rerender: () => void): HTMLElement {
  const today = app.today();
  const answered = app.todayRecord() !== undefined;
  const list = app.friends.filter((f) => dayNumber(f.day) >= dayNumber(today));
  return h(
    "section",
    { class: "sheet plain" },
    h("h2", null, "今日の友達"),
    list.length === 0
      ? h("p", { class: "muted" }, "まだ届いていません。友達から結果のリンクをもらうと、ここに並びます。")
      : h(
          "ul",
          { class: "friends" },
          list.map((f) => friendItem(app, f, isFriendHidden(f, today, answered))),
        ),
    h(
      "div",
      { class: "actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn text",
          onclick: () => {
            app.tab = "friends";
            rerender();
          },
        },
        "友達の画面を開く",
      ),
    ),
  );
}

export function viewFriends(app: App, rerender: () => void): Node[] {
  const today = app.today();
  const answered = app.todayRecord() !== undefined;
  const todays = app.friends.filter((f) => dayNumber(f.day) >= dayNumber(today));
  const past = app.friends.filter((f) => dayNumber(f.day) < dayNumber(today)).slice(0, 30);
  const input = h("textarea", { id: "incoming", rows: 2, placeholder: "友達からもらったリンクを貼り付け" });
  const out: Node[] = [header(app)];

  if (app.pendingInvite) {
    const inv = app.pendingInvite;
    const certName = app.index.certs.find((c) => c.id === inv.cert)?.short ?? "（この資格はありません）";
    out.push(
      h(
        "section",
        { class: "sheet" },
        h("h2", null, "招待に合わせますか"),
        h(
          "p",
          null,
          `合言葉「${inv.group}」、${certName}、${formatMinutes(inv.window.start)}〜${formatMinutes(inv.window.end)} に合わせると、招待した人と同じ時刻に同じ問題が出ます。`,
        ),
        h("p", { class: "note" }, "今日の合図の時刻と問題も変わります。これまでの記録はそのまま残ります。"),
        h(
          "div",
          { class: "actions" },
          h(
            "button",
            {
              type: "button",
              class: "btn primary",
              onclick: () => {
                app.acceptInvite();
                toast("合言葉を合わせました");
                rerender();
              },
            },
            "合わせる",
          ),
          h(
            "button",
            {
              type: "button",
              class: "btn",
              onclick: () => {
                app.pendingInvite = null;
                rerender();
              },
            },
            "やめる",
          ),
        ),
      ),
    );
  }

  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "今日の友達"),
      todays.length === 0
        ? h("p", { class: "muted" }, "まだ届いていません。")
        : h(
            "ul",
            { class: "friends" },
            todays.map((f) => friendItem(app, f, isFriendHidden(f, today, answered))),
          ),
      !answered && todays.length > 0
        ? h("p", { class: "note" }, "今日の1問に答えると、友達の結果が見られます。")
        : null,
    ),
  );

  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "友達の結果を受け取る"),
      h(
        "p",
        { class: "muted small" },
        "リンクを開くと自動で入ります。ホーム画面に追加したアプリで受け取るときは、ここに貼り付けてください。",
      ),
      h("div", { class: "field" }, h("label", { for: "incoming", class: "sr-only" }, "リンク"), input),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn primary",
            onclick: () => {
              const inc = parseIncoming(input.value);
              if (!inc) return toast("読み取れませんでした。リンク全体を貼り付けてください");
              app.receive(inc).then((message) => {
                toast(message);
                rerender();
              });
            },
          },
          "受け取る",
        ),
      ),
    ),
  );

  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "同じ合図で勉強する"),
      h(
        "p",
        { class: "muted small" },
        "合言葉と時間帯が同じ人どうしは、毎日同じ時刻に「今だ！」が来て、同じ問題が出ます。サーバーは使いません。合言葉から端末ごとに同じ時刻を計算しています。",
      ),
      h("p", null, `あなたの合言葉: `, h("strong", null, app.settings.group)),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          { type: "button", class: "btn primary", onclick: () => shareOrCopy(app.inviteUrl(), "今だ！一問への招待") },
          "招待リンクを送る",
        ),
        h(
          "button",
          { type: "button", class: "btn", onclick: () => showLinkDialog(app.inviteUrl(), "招待の QR", true) },
          "QR を出す",
        ),
      ),
    ),
  );

  if (past.length > 0) {
    out.push(
      h(
        "section",
        { class: "sheet plain" },
        h("h2", null, "これまでに受け取った結果"),
        h(
          "ul",
          { class: "friends" },
          past.map((f) => {
            const li = friendItem(app, f, false);
            li.querySelector(".friend-detail")?.prepend(`${formatDayJa(f.day)} `);
            return li;
          }),
        ),
      ),
    );
  }
  return out;
}

// ───────── 記録 ─────────

export function viewRecords(app: App): Node[] {
  const today = app.today();
  const cert = app.cert();
  const s = app.streak();
  const sum = summarize(app.records, cert.id);
  const out: Node[] = [header(app)];

  out.push(
    h(
      "div",
      { class: "numbers" },
      h("div", null, h("b", null, `${s.current}日`), h("span", null, "いまの連続")),
      h("div", null, h("b", null, `${s.best}日`), h("span", null, "いちばん長い連続")),
      h(
        "div",
        null,
        h("b", null, percent(sum.accuracy)),
        h("span", null, `正答率（${cert.short}・${sum.answered}問）`),
      ),
      h("div", null, h("b", null, percent(sum.ontimeRate)), h("span", null, "定刻に答えた割合")),
    ),
  );

  // 出席簿（5 週間、日曜はじまり）
  const all = new Map(attendance(app.records, app.settings.firstDay, today).map((a) => [a.day, a.mark]));
  const wd = new Date(`${today}T12:00:00`).getDay();
  const start = addDays(today, -(wd + 28));
  const cells: Node[] = ["日", "月", "火", "水", "木", "金", "土"].map((d) => h("div", { class: "wd" }, d));
  for (let i = 0; i < 35; i++) {
    const day = addDays(start, i);
    const future = day > today;
    const mark = all.get(day);
    const d = Number(day.slice(8));
    cells.push(
      h(
        "div",
        {
          class: future || !mark ? "out" : undefined,
          "aria-label": mark ? `${formatDayJa(day)} ${MARK_NAME[mark]}` : undefined,
        },
        d,
        mark ? h("span", { class: `mark mark-${mark}`, "aria-hidden": "true" }, MARK_TEXT[mark]) : null,
      ),
    );
  }
  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "出席簿"),
      h("div", { class: "calendar" }, cells),
      h(
        "div",
        { class: "legend" },
        h("span", null, h("span", { class: "mark-ontime" }, "○"), " 定刻（10分以内）"),
        h("span", null, h("span", { class: "mark-late" }, "△"), " 遅刻"),
        h("span", null, h("span", { class: "mark-absent" }, "／"), " 欠席"),
      ),
    ),
  );

  const ds = domainStats(app.records, cert.id, cert.domains);
  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "分野ごとの正答率"),
      sum.answered === 0 ? h("p", { class: "muted" }, "答えるとここに分野ごとの正答率が出ます。") : null,
      h(
        "ul",
        { class: "domains" },
        ds.map((d) => {
          const fill = h("i");
          fill.style.width = `${Math.round((d.rate ?? 0) * 100)}%`;
          return h(
            "li",
            { class: d.weak ? "weak" : undefined },
            h(
              "div",
              { class: "domain-row" },
              h("span", null, d.name, d.weak ? h("span", { class: "weak-tag" }, "苦手") : null),
              h("b", null, d.total ? `${percent(d.rate)}（${d.correct}/${d.total}）` : "まだ"),
            ),
            h("div", { class: "meter", "aria-hidden": "true" }, fill),
          );
        }),
      ),
      h(
        "p",
        { class: "note" },
        `「苦手」は ${3} 問以上答えて、全体より正答率が低く 7 割に届かない分野です。「苦手からもう1問」はここから多めに出します。`,
      ),
    ),
  );

  const recent = [...app.records].sort((a, b) => b.answeredAt - a.answeredAt).slice(0, 15);
  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "最近の回答"),
      recent.length === 0
        ? h("p", { class: "muted" }, "まだありません。")
        : h(
            "ul",
            { class: "history" },
            recent.map((r) => {
              const q = app.questions.get(r.cert)?.find((x) => x.id === r.qid);
              const text = q ? q.q.replace(/\*\*/g, "") : r.qid;
              return h(
                "li",
                null,
                h(
                  "span",
                  { class: r.correct ? "mark-ontime" : "mark-absent", "aria-label": r.correct ? "正解" : "不正解" },
                  r.correct ? "○" : "×",
                ),
                h(
                  "div",
                  null,
                  h(
                    "div",
                    { class: "muted small" },
                    `${formatDayJa(r.day)}　${r.kind === "extra" ? "練習" : r.status === "ontime" ? "定刻" : `遅刻 ${formatAfter(r.minutesAfter)}`}`,
                  ),
                  h("div", { class: "q" }, text),
                ),
              );
            }),
          ),
    ),
  );
  return out;
}

// ───────── 設定 ─────────

let installPrompt: (Event & { prompt: () => Promise<void> }) | null = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e as typeof installPrompt;
});

function toggle(id: string, label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = h("input", { type: "checkbox", id: `t-${id}` });
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  return h("label", { class: "toggle", for: `t-${id}` }, input, h("span", null, label));
}

function hourOptions(selected: number, from: number, to: number): HTMLOptionElement[] {
  const out: HTMLOptionElement[] = [];
  for (let m = from; m <= to; m += 30) {
    const o = h("option", { value: m }, formatMinutes(m));
    if (m === selected) o.selected = true;
    out.push(o);
  }
  return out;
}

export function viewSettings(app: App, rerender: () => void): Node[] {
  const s = app.settings;
  const out: Node[] = [header(app)];
  const w = app.window();

  const name = h("input", {
    id: "nickname",
    value: s.nickname,
    maxlength: 12,
    autocomplete: "nickname",
    placeholder: "友達に見える名前",
  });
  name.addEventListener("change", () => {
    app.updateSettings({ nickname: cleanNickname(name.value) });
    toast("名前を保存しました");
  });
  const cert = h(
    "select",
    { id: "cert" },
    app.index.certs.map((c) => {
      const o = h("option", { value: c.id }, `${c.short}（${c.count}問）`);
      if (c.id === s.cert) o.selected = true;
      return o;
    }),
  );
  cert.addEventListener("change", () => app.updateSettings({ cert: cert.value }));
  const startSel = h("select", { id: "w-start", "aria-label": "始まり" }, hourOptions(w.start, 0, 23 * 60 + 30));
  const endSel = h("select", { id: "w-end", "aria-label": "終わり" }, hourOptions(w.end, 30, 24 * 60));
  const onWindow = () => {
    const start = Number(startSel.value);
    const end = Number(endSel.value);
    if (end - start < 30) return toast("終わりは始まりより 30 分以上あとにしてください");
    app.updateSettings({ windowStart: start, windowEnd: end });
    toast("時間帯を保存しました");
  };
  startSel.addEventListener("change", onWindow);
  endSel.addEventListener("change", onWindow);
  const group = h("input", { id: "group", value: s.group, maxlength: 24, autocapitalize: "none", spellcheck: "false" });
  group.addEventListener("change", () => {
    const g = cleanGroup(group.value);
    if (!g) return toast("合言葉を入れてください");
    app.updateSettings({ group: g });
    toast("合言葉を保存しました");
  });

  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "勉強の設定"),
      h("div", { class: "field" }, h("label", { for: "cert" }, "資格"), cert),
      h("div", { class: "field" }, h("label", { for: "nickname" }, "名前"), name),
      h(
        "div",
        { class: "field" },
        h("span", { class: "label" }, "合図が来る時間帯"),
        h("div", { class: "row" }, startSel, h("span", null, "〜"), endSel),
        h(
          "p",
          { class: "note" },
          `この中のどこかで 1 日 1 回。合図から ${ANSWER_WINDOW_MIN} 分以内が定刻です。今日の合図がもう来ていれば、変えた設定は明日から使います（今日の時刻と問題は変わりません）。`,
        ),
      ),
      h(
        "div",
        { class: "field" },
        h("label", { for: "group" }, "合言葉"),
        h(
          "div",
          { class: "row" },
          group,
          h(
            "button",
            {
              type: "button",
              class: "btn",
              onclick: () => {
                app.updateSettings({ group: randomGroupCode() });
                rerender();
              },
            },
            "作り直す",
          ),
        ),
        h(
          "p",
          { class: "note" },
          "友達と同じにすると、同じ時刻に同じ問題が出ます（友達の画面から招待リンクも送れます）。",
        ),
      ),
    ),
  );

  const st = notificationState();
  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "合図の受け取り方"),
      h("h3", null, "音と振動"),
      h(
        "div",
        { class: "toggles" },
        toggle("sound", "合図で音を鳴らす", s.sound, (v) => app.updateSettings({ sound: v })),
        toggle("vibrate", "合図で振動する", s.vibrate, (v) => app.updateSettings({ vibrate: v })),
      ),
      h(
        "p",
        { class: "note" },
        "音は、一度画面に触れたあとから鳴らせます。iPhone のブラウザは振動に対応していません。",
      ),
      h("h3", null, "通知"),
      h(
        "p",
        { class: "muted small" },
        st === "unsupported"
          ? "このブラウザは通知に対応していません。iPhone はホーム画面に追加すると使えます（iOS 16.4 以降）。"
          : st === "granted"
            ? "許可済み。アプリを開いている間（裏に回しているときも含む）に合図が来ると通知します。完全に閉じているときは届かないことがあります。"
            : st === "denied"
              ? "ブロックされています。ブラウザのサイトの設定から許可できます。"
              : "許可すると、アプリを開いている間に合図を通知で知らせます。",
      ),
      st === "default"
        ? h(
            "div",
            { class: "actions" },
            h(
              "button",
              {
                type: "button",
                class: "btn primary",
                onclick: async () => {
                  await askNotification();
                  rerender();
                },
              },
              "通知を許可する",
            ),
          )
        : null,
      h("h3", null, "カレンダー（閉じていても確実）"),
      h(
        "p",
        { class: "muted small" },
        "これから 30 日ぶんの合図の時刻を、通知つきの予定（.ics）として書き出します。スマホのカレンダーに読み込むと、アプリを閉じていてもカレンダーが知らせます。そのかわり時刻が先に分かります。時間帯や合言葉を変えたら書き出し直してください。",
      ),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              download(`ichimon-signal-${app.today()}.ics`, new Blob([app.ics(30)], { type: "text/calendar" }));
            },
          },
          "カレンダーに書き出す",
        ),
      ),
      h("h3", null, "ホーム画面に追加"),
      installPrompt
        ? h(
            "div",
            { class: "actions" },
            h(
              "button",
              {
                type: "button",
                class: "btn",
                onclick: async () => {
                  await installPrompt?.prompt();
                  installPrompt = null;
                  rerender();
                },
              },
              "ホーム画面に追加する",
            ),
          )
        : h(
            "p",
            { class: "muted small" },
            "iPhone は Safari の共有ボタンから「ホーム画面に追加」。Android の Chrome はメニューから「アプリをインストール」。追加するとオフラインでも開けます。",
          ),
    ),
  );

  const file = h("input", { type: "file", accept: "application/json,.json", class: "sr-only", id: "import" });
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    const b = readBackup(await f.text(), app.settings, app.now());
    file.value = "";
    if (!b) return toast("このファイルは読み込めません");
    if (!confirm(describeImport(b, { records: app.records.length, friends: app.friends.length }))) return;
    if (app.replaceAll(b.settings, b.records, b.friends)) toast(`記録 ${b.records.length} 件を読み込みました`);
    rerender();
  });
  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "記録"),
      h(
        "p",
        { class: "muted small" },
        app.persistent
          ? "記録はこの端末のブラウザの中だけにあります。機種変更の前に書き出してください。"
          : "この画面では記録を保存できません（お試し表示・プライベートモードなど）。閉じると消えます。",
      ),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              const text = JSON.stringify(makeBackup(app.settings, app.records, app.friends, app.now()), null, 1);
              download(`ichimon-backup-${app.today()}.json`, new Blob([text], { type: "application/json" }));
            },
          },
          "書き出す",
        ),
        h("label", { class: "btn", for: "import" }, "読み込む"),
        file,
        h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              if (confirm("記録と設定をすべて消します。元に戻せません。")) {
                app.clearAll();
                toast("すべて消しました");
                rerender();
              }
            },
          },
          "すべて消す",
        ),
      ),
    ),
  );

  const src = app.index.source;
  out.push(
    h(
      "section",
      { class: "sheet plain" },
      h("h2", null, "問題について"),
      h(
        "p",
        { class: "muted small" },
        `問題は「合格マークシート」（${src.license} ライセンス）から取り込んだものです。版 ${src.commit.slice(0, 7)}。非公式の教材です。試験の最新情報は各公式サイトで確かめてください。`,
      ),
      h(
        "p",
        { class: "small" },
        h("a", { href: src.repo, rel: "noopener noreferrer", target: "_blank" }, src.repo.replace("https://", "")),
      ),
    ),
  );
  return out;
}
