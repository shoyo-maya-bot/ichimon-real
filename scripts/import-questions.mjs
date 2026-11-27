// 問題データの取り込み（ビルド前に手で実行し、できた JSON をコミットする）。
// 出典: shoyo-maya-bot/goukaku-marksheet の data/<資格>.js と data/<資格>-b*.js（MIT）
//
// 使い方:
//   npm run import-questions                 # 下の SOURCE_COMMIT を一時フォルダに取得して取り込む
//   npm run import-questions -- --src <dir>  # 手元に clone 済みのリポジトリから取り込む（コミットは記録だけ）
//
// アプリは実行時に他のリポジトリを取りに行かない。ここで public/data/ に書いた JSON だけを使う。
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SOURCE_REPO = "https://github.com/shoyo-maya-bot/goukaku-marksheet";
// 取り込む版。更新するときはこの値を変えて実行し、差分を確かめてからコミットする
const SOURCE_COMMIT = "436d501d8ded852d525f6828b3d1b7f47b136880";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = join(root, "public", "data");

const args = process.argv.slice(2);
const srcIndex = args.indexOf("--src");
let srcDir = srcIndex >= 0 ? args[srcIndex + 1] : undefined;
let tempDir;

try {
  let commit = SOURCE_COMMIT;
  if (!srcDir) {
    tempDir = await mkdtemp(join(tmpdir(), "ichimon-src-"));
    const git = (...a) => execFileSync("git", a, { cwd: tempDir, stdio: ["ignore", "pipe", "inherit"] }).toString();
    git("init", "--quiet");
    git("remote", "add", "origin", SOURCE_REPO);
    git("fetch", "--quiet", "--depth", "1", "origin", SOURCE_COMMIT);
    git("checkout", "--quiet", "FETCH_HEAD");
    srcDir = tempDir;
  } else {
    try {
      commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: srcDir }).toString().trim();
    } catch {
      commit = "unknown";
    }
  }

  const dataDir = join(srcDir, "data");
  const files = (await readdir(dataDir)).filter((f) => /^[a-z0-9]+(-b\d+)?\.js$/.test(f));
  // 本体（saa.js）を先に、追加問題（saa-b1.js …）を後に読む
  files.sort(
    (a, b) => Number(a.includes("-")) - Number(b.includes("-")) || a.localeCompare(b, "en", { numeric: true }),
  );

  // データは window.CERTS に代入するだけの JS。何も持たない別の文脈で評価する
  const context = vm.createContext({ window: {} });
  for (const f of files) {
    vm.runInContext(await readFile(join(dataDir, f), "utf8"), context, { filename: f, timeout: 2000 });
  }
  // 別の文脈のオブジェクトを、こちらの普通のオブジェクトにする
  const certs = JSON.parse(JSON.stringify(context.window.CERTS ?? {}));

  const index = { source: { repo: SOURCE_REPO, commit, license: "MIT" }, certs: [] };
  const problems = [];
  for (const id of Object.keys(certs).sort()) {
    const c = certs[id];
    const domainIds = new Set((c.domains ?? []).map((d) => d.id));
    const seen = new Set();
    const questions = [];
    for (const q of c.questions ?? []) {
      const where = `${id}/${q?.id}`;
      const ok =
        typeof q?.id === "string" &&
        /^[a-z0-9-]{1,40}$/.test(q.id) &&
        !seen.has(q.id) &&
        domainIds.has(q.domain) &&
        typeof q.q === "string" &&
        Array.isArray(q.choices) &&
        q.choices.length >= 2 &&
        q.choices.length <= 6 &&
        q.choices.every((x) => typeof x === "string") &&
        Array.isArray(q.answer) &&
        q.answer.length >= 1 &&
        q.answer.every((n) => Number.isInteger(n) && n >= 0 && n < q.choices.length) &&
        typeof q.exp === "string";
      if (!ok) {
        problems.push(where);
        continue;
      }
      seen.add(q.id);
      questions.push({
        id: q.id,
        domain: q.domain,
        q: q.q,
        choices: q.choices,
        answer: [...new Set(q.answer)].sort((a, b) => a - b),
        exp: q.exp,
      });
    }
    if (questions.length === 0) continue;
    index.certs.push({
      id,
      name: c.name,
      short: c.short,
      code: c.code,
      tagline: c.tagline,
      domains: c.domains.map((d) => ({ id: d.id, name: d.name })),
      count: questions.length,
    });
    await writeFile(join(outDir, `${id}.json`), `${JSON.stringify({ id, questions })}\n`);
  }
  await writeFile(join(outDir, "index.json"), `${JSON.stringify(index, null, 2)}\n`);

  const total = index.certs.reduce((s, c) => s + c.count, 0);
  console.log(
    `取り込み: ${index.certs.map((c) => `${c.short} ${c.count}問`).join(" / ")}（計 ${total} 問, ${commit.slice(0, 7)}）`,
  );
  if (problems.length > 0) {
    console.warn(`形式が合わずに飛ばした問題 ${problems.length} 件: ${problems.slice(0, 10).join(", ")}`);
  }
} finally {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
}
