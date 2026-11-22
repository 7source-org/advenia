import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma 7 doesn't load .env itself; fresh clones/CI/Docker have none (variables come from the environment)
if (existsSync(".env")) process.loadEnvFile();

export default defineConfig({
    schema: "prisma/schema.prisma",
    migrations: {
        path: "prisma/migrations",
        // --env-file-if-exists: loaded before any import (@/lib/env validates on import)
        seed: "tsx --env-file-if-exists=.env prisma/seed.ts",
    },
    datasource: {
        // Don't use env() here: it throws when the variable is missing, which would break
        // the postinstall `prisma generate` on fresh clones/CI without .env (generate needs no connection).
        url: process.env.DATABASE_URL ?? "",
    },
});
