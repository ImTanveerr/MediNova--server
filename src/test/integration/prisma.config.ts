import { defineConfig } from "prisma/config";

/*
 * Prisma settings for the integration tests only: the same schema and migrations, pointed at the
 * throwaway test database (DATABASE_URL is set by globalSetup.ts). It never reads .env.
 */
export default defineConfig({
    schema: "../../../prisma/schema",
    migrations: { path: "../../../prisma/migrations" },
    datasource: { url: process.env.DATABASE_URL ?? "" },
});
