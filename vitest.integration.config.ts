import { defineConfig } from "vitest/config";

/*
 * Integration tests: real queries and transactions against a throwaway PostgreSQL started for the
 * run (src/test/integration/globalSetup.ts). Run with `pnpm test:integration`.
 */
export default defineConfig({
    test: {
        environment: "node",
        include: ["src/**/*.int.test.ts"],
        globalSetup: ["src/test/integration/globalSetup.ts"],
        setupFiles: ["src/test/integration/setup.ts"],
        // One shared database: files run one after another, and each test starts from empty tables.
        fileParallelism: false,
        testTimeout: 60_000,
        hookTimeout: 240_000,
    },
});
