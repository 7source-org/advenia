import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

// Runs once before the service tests: creates the test database when missing, recreates it if an applied migration's
// SQL drifted, and applies every migration to it.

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

async function hasMigrationDrift(connectionString: string, expected: Map<string, string>): Promise<boolean> {
    const dbClient = new Client({ connectionString });
    await dbClient.connect();
    try {
        const { rows } = await dbClient.query<{ migration_name: string; checksum: string }>(
            'SELECT migration_name, checksum FROM "_prisma_migrations" WHERE rolled_back_at IS NULL',
        );
        return rows.some(({ migration_name, checksum }) => expected.get(migration_name) !== checksum);
    } catch (error) {
        // Fresh database without `_prisma_migrations` yet has no drift to clear.
        if (typeof error === "object" && error !== null && "code" in error && error.code === "42P01") return false;
        throw error;
    } finally {
        await dbClient.end();
    }
}

export default async function setup(project: TestProject) {
    // The db project's env (vitest.config.mts) names the test database
    const url = new URL(String(project.config.env.DATABASE_URL));
    const name = decodeURIComponent(url.pathname.slice(1));
    // Every test empties the tables: refuse anything that doesn't look like a throwaway database
    if (!name.endsWith("_test")) throw new Error(`The service test database must end in "_test" (got "${name}")`);
    const safeName = name.replaceAll('"', '""');

    const server = new URL(url);
    server.pathname = "/postgres";
    const client = new Client({ connectionString: server.toString() });
    try {
        await client.connect();
    } catch (error) {
        throw new Error(`Service tests need Postgres at ${url.host} — run \`docker compose up -d\` first`, { cause: error });
    }
    try {
        const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
        if (!rowCount) {
            await client.query(`CREATE DATABASE "${safeName}"`);
        } else {
            const expected = localMigrationChecksums(path.resolve(__dirname, "../../../prisma/migrations"));
            if (await hasMigrationDrift(url.toString(), expected)) {
                await client.query(`DROP DATABASE "${safeName}" WITH (FORCE)`);
                await client.query(`CREATE DATABASE "${safeName}"`);
            }
        }
    } finally {
        await client.end();
    }

    execFileSync("npx", ["prisma", "migrate", "deploy"], {
        env: { ...process.env, DATABASE_URL: url.toString() },
        stdio: ["ignore", "ignore", "inherit"],
    });
}
