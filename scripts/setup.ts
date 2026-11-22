import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

// One command from a fresh clone to a running app: `npm run setup` (after `npm install`).
// Idempotent — safe to run again. `--no-docker` skips `docker compose` (bring your own Postgres/S3/SMTP).

const skipDocker = process.argv.includes("--no-docker");
const step = (message: string) => console.log(`\n\u001b[1m▸ ${message}\u001b[0m`);
const run = (command: string) => execSync(command, { stdio: "inherit" });

step("Environment (.env)");
if (existsSync(".env")) {
    console.log("  .env already exists — kept as is");
} else {
    copyFileSync(".env.example", ".env");
    console.log("  created .env from .env.example");
}
const envFile = readFileSync(".env", "utf8");
if (/^BETTER_AUTH_SECRET=\s*$/m.test(envFile)) {
    writeFileSync(".env", envFile.replace(/^BETTER_AUTH_SECRET=\s*$/m, `BETTER_AUTH_SECRET=${randomBytes(32).toString("base64")}`));
    console.log("  generated BETTER_AUTH_SECRET");
}

if (skipDocker) {
    step("Services — skipped (--no-docker): DATABASE_URL, STORAGE_* and SMTP_* in .env must point to yours");
} else {
    step("Services (docker compose: PostgreSQL, SeaweedFS S3, Mailpit)");
    run("docker compose up -d --wait");
}

step("Database migrations");
run("npx prisma migrate deploy");

step("Seed (admin user and sample data)");
run("npm run db:seed");

// Read after the steps above: .env may have just been created
process.loadEnvFile(".env");
const mailUi = `http://localhost:${process.env.MAILPIT_UI_PORT ?? "8025"}`;
console.log(`
\u001b[32m✔ Ready.\u001b[0m

  npm run dev          ${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}
  Sign in as           ${process.env.SEED_ADMIN_EMAIL ?? "admin@example.com"} (password: SEED_ADMIN_PASSWORD in .env)
  API docs             /api-docs
  E-mails sent (dev)   ${skipDocker ? "your SMTP server" : mailUi}
  Before committing    npm run check && npm run test:e2e
`);
