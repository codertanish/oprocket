import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // each e2e file boots a JVM (~1 GB); run files one after another
    fileParallelism: false,
  },
});
