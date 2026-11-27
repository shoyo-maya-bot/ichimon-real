import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

/**
 * ビルドのたびに、できたファイルの一覧を埋め込んだ Service Worker（sw.js）を作る。
 * 一覧と中身から版の名前を決めるので、中身が変われば古いキャッシュは消える。
 */
function serviceWorker(): Plugin {
  return {
    name: "ichimon-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const publicDir = join(root, "public");
      const publicFiles = listFiles(publicDir).map((p) => relative(publicDir, p).split(sep).join("/"));
      const files = ["./", ...Object.keys(bundle), ...publicFiles].filter((f) => !f.endsWith(".map")).sort();
      const hash = createHash("sha256");
      for (const f of Object.keys(bundle).sort()) {
        const item = bundle[f];
        if (!item) continue;
        hash.update(f);
        hash.update(item.type === "chunk" ? item.code : item.source);
      }
      for (const f of publicFiles) hash.update(f).update(readFileSync(join(publicDir, f)));
      const version = `ichimon-${hash.digest("hex").slice(0, 12)}`;
      const template = readFileSync(join(root, "src", "sw.js"), "utf8");
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: template.replace("__VERSION__", JSON.stringify(version)).replace("__PRECACHE__", JSON.stringify(files)),
      });
    },
  };
}

/** 公開用のビルドにだけ CSP を入れる（開発サーバーは style を JS で差し込むため） */
function contentSecurityPolicy(): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join("; ");
  return {
    name: "ichimon-csp",
    apply: "build",
    transformIndexHtml: (html) =>
      html.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      ),
  };
}

export default defineConfig({
  // GitHub Pages の /<リポジトリ名>/ でも手元でも動くように相対パスにする
  base: "./",
  build: { target: "es2022", sourcemap: false },
  plugins: [contentSecurityPolicy(), serviceWorker()],
});
