import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "node",
        include: ["src/**/*.test.ts"],
        // Integration tests need a database: `pnpm test:integration` (vitest.integration.config.ts).
        exclude: ["src/**/*.int.test.ts", "node_modules/**"],
        // Placeholder settings for every test (see the file).
        setupFiles: ["src/test/setup.ts"],
        // Unit tests never touch the real database, Stripe or email: those modules are mocked per test.
        restoreMocks: true,
    },
});
