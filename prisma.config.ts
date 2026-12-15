// Prisma CLI settings (generate, migrate). Only DATABASE_URL is needed here, so this reads it
// straight from the environment instead of validating every app setting: `prisma generate`
// then works on a fresh clone or in CI without the full .env.
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
