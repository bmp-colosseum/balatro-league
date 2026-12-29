import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));
const nextStub = path.resolve(root, "vitest.next-stub.ts");

export default defineConfig({
  // Lets a test drive web/lib services; the stubs cover the two Next-only imports.
  resolve: { alias: { "@": path.resolve(root, "web"), "server-only": nextStub, "next/cache": nextStub } },
  test: {
    environment: "node",
    globalSetup: ["./vitest.integration-global.ts"],
    setupFiles: ["./vitest.integration-setup.ts"],
    include: ["src/**/*.integration.test.ts", "web/lib/**/*.integration.test.ts"],
    // One shared DB → run serially in a single process to avoid cross-test races.
    fileParallelism: false,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 30_000,
    hookTimeout: 120_000, // first run downloads/initialises Postgres
  },
});
