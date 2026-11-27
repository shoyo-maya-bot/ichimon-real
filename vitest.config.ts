import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // 日付の区切りは端末の時刻で決まるので、テストは日本時間に固定する
    env: { TZ: "Asia/Tokyo" },
  },
});
