import { execFileSync } from "node:child_process";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

// Runs once before the service tests: creates the test database when missing and applies every migration to it.

export default async function setup(project: TestProject) {
    // The db project's env (vitest.config.mts) names the test database
    const url = new URL(String(project.config.env.DATABASE_URL));
    const name = decodeURIComponent(url.pathname.slice(1));
    // Every test empties the tables: refuse anything that doesn't look like a throwaway database
    if (!name.endsWith("_test")) throw new Error(`The service test database must end in "_test" (got "${name}")`);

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
        if (!rowCount) await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
    } finally {
        await client.end();
    }

    execFileSync("npx", ["prisma", "migrate", "deploy"], {
        env: { ...process.env, DATABASE_URL: url.toString() },
        stdio: ["ignore", "ignore", "inherit"],
    });
}
