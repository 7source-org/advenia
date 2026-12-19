import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

// Runs once before the service tests: ensures the base test database (`<name>`) is migrated (skipping `prisma migrate
// deploy` when already current) and clones per-worker databases (`<name>_w2..wN`) via Postgres `TEMPLATE` so db test
// files can run in parallel with full isolation.

function localMigrationChecksums(migrationsDir: string): Map<string, string> {
    const checksums = new Map<string, string>();
    for (const entry of readdirSync(migrationsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const sqlPath = path.join(migrationsDir, entry.name, "migration.sql");
        if (!existsSync(sqlPath)) continue;
        checksums.set(entry.name, createHash("sha256").update(readFileSync(sqlPath)).digest("hex"));
    }
    return checksums;
}

type MigrationState = "current" | "behind" | "drift";

async function migrationState(connectionString: string, expected: Map<string, string>): Promise<MigrationState> {
    const dbClient = new Client({ connectionString });
    await dbClient.connect();
    try {
        const { rows } = await dbClient.query<{ migration_name: string; checksum: string; finished_at: Date | null }>(
            'SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" WHERE rolled_back_at IS NULL',
        );
        if (rows.some(({ migration_name, checksum, finished_at }) => !finished_at || expected.get(migration_name) !== checksum)) {
            return "drift";
        }
        return rows.length === expected.size ? "current" : "behind";
    } catch (error) {
        // Fresh database without `_prisma_migrations` yet just needs migrations applied.
        if (typeof error === "object" && error !== null && "code" in error && error.code === "42P01") return "behind";
        throw error;
    } finally {
        await dbClient.end();
    }
}

function databaseUrlFor(baseUrl: URL, dbName: string): string {
    const copy = new URL(baseUrl);
    copy.pathname = `/${encodeURIComponent(dbName)}`;
    return copy.toString();
}

export default async function setup(project: TestProject) {
    // The db project's env (vitest.config.mts) names the base test database and worker count
    const url = new URL(String(project.config.env.DATABASE_URL));
    const name = decodeURIComponent(url.pathname.slice(1));
    // Every test empties the tables: refuse anything that doesn't look like a throwaway database
    if (!name.endsWith("_test")) throw new Error(`The service test database must end in "_test" (got "${name}")`);
    const safeName = name.replaceAll('"', '""');
    const workers = Math.min(8, Math.max(1, Number(project.config.env.DB_TEST_WORKERS) || 4));
    const expected = localMigrationChecksums(path.resolve(__dirname, "../../prisma/migrations"));

    const server = new URL(url);
    server.pathname = "/postgres";
    const client = new Client({ connectionString: server.toString() });
    try {
        await client.connect();
    } catch (error) {
        throw new Error(`Service tests need Postgres at ${url.host} — run \`docker compose up -d\` first`, { cause: error });
    }
    try {
        const { rows: existingRows } = await client.query<{ datname: string }>(
            "SELECT datname FROM pg_database WHERE datname = $1 OR datname LIKE $2",
            [name, `${name}_w%`],
        );
        const existing = new Set(existingRows.map(({ datname }) => datname));

        let baseUpdated = false;
        if (!existing.has(name)) {
            await client.query(`CREATE DATABASE "${safeName}"`);
            baseUpdated = true;
        } else {
            const state = await migrationState(url.toString(), expected);
            if (state === "drift") {
                await client.query(`DROP DATABASE "${safeName}" WITH (FORCE)`);
                await client.query(`CREATE DATABASE "${safeName}"`);
                baseUpdated = true;
            } else if (state === "behind") {
                baseUpdated = true;
            }
        }

        if (baseUpdated) {
            execFileSync("npx", ["prisma", "migrate", "deploy"], {
                env: { ...process.env, DATABASE_URL: url.toString() },
                stdio: ["ignore", "ignore", "inherit"],
            });
        }

        const base = new Client({ connectionString: url.toString() });
        await base.connect();
        try {
            await base.query("SELECT '[1,0]'::public.halfvec <=> '[0,1]'::public.halfvec");
        } catch (error) {
            throw new Error(
                "Service tests require pgvector with halfvec. Start pgvector/pgvector:pg18 and follow README upgrade instructions.",
                { cause: error },
            );
        } finally {
            await base.end();
        }

        // Provision worker databases (`<name>_w2..wN`) by cloning `<name>` via Postgres TEMPLATE
        const staleWorkers: string[] = [];
        for (let w = 2; w <= workers; w += 1) {
            const workerName = `${name}_w${w}`;
            if (baseUpdated || !existing.has(workerName)) {
                staleWorkers.push(workerName);
            } else if ((await migrationState(databaseUrlFor(url, workerName), expected)) !== "current") {
                staleWorkers.push(workerName);
            }
        }

        if (staleWorkers.length) {
            // Postgres requires no active connections to the template database while cloning
            await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [
                name,
            ]);
            for (const workerName of staleWorkers) {
                const safeWorker = workerName.replaceAll('"', '""');
                await client.query(`DROP DATABASE IF EXISTS "${safeWorker}" WITH (FORCE)`);
                await client.query(`CREATE DATABASE "${safeWorker}" TEMPLATE "${safeName}"`);
            }
        }
    } finally {
        await client.end();
    }
}
