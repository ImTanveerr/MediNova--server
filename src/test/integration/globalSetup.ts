import EmbeddedPostgres from "embedded-postgres";
import { execSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";

/*
 * Starts a throwaway PostgreSQL in a temporary folder, applies every migration, and hands its
 * address to the tests. It is deleted afterwards. The project's real database is never used.
 */

declare module "vitest" {
    export interface ProvidedContext {
        databaseUrl: string;
    }
}

const freePort = () =>
    new Promise<number>((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as net.AddressInfo;
            server.close(() => resolve(port));
        });
    });

export default async function setup(project: TestProject) {
    const port = await freePort();
    const databaseDir = fs.mkdtempSync(path.join(os.tmpdir(), "medinova-test-db-"));
    const postgres = new EmbeddedPostgres({
        databaseDir,
        port,
        user: "medinova_test",
        password: "medinova_test",
        persistent: false,
        onLog: () => undefined,
        onError: () => undefined,
    });
    await postgres.initialise();
    await postgres.start();
    await postgres.createDatabase("medinova_test");

    const databaseUrl = `postgresql://medinova_test:medinova_test@127.0.0.1:${port}/medinova_test`;
    execSync("npx prisma migrate deploy --config src/test/integration/prisma.config.ts", {
        env: { ...process.env, DATABASE_URL: databaseUrl },
        stdio: "pipe",
    });
    project.provide("databaseUrl", databaseUrl);

    return async () => {
        await postgres.stop();
        fs.rmSync(databaseDir, { recursive: true, force: true });
    };
}
