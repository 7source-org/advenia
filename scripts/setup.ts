import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

// One command from a fresh clone to a running app: `npm run setup` (after `npm install`).
// Idempotent — safe to run again. `--no-docker` skips `docker compose` (bring your own Postgres/S3/SMTP).

const skipDocker = process.argv.includes("--no-docker");
const step = (message: string) => console.log(`\n\u001b[1m▸ ${message}\u001b[0m`);
const run = (command: string) => execSync(command, { stdio: "inherit" });

/**
 * Where `docker compose` publishes its ports: the daemon's host. Usually this machine, but with a remote daemon
 * (`DOCKER_HOST=tcp://<host>:2375`) the ports open on that host, not on localhost.
 */
function dockerServicesHost(): string {
    try {
        const { protocol, hostname } = new URL(process.env.DOCKER_HOST ?? "");
        if (protocol === "tcp:" && hostname && !["localhost", "127.0.0.1", "::1"].includes(hostname)) return hostname;
    } catch {
        // Unset, or a unix socket: the ports are on this machine
    }
    return "localhost";
}

const servicesHost = skipDocker ? "localhost" : dockerServicesHost();
// The .env.example lines that reach the docker compose services
const SERVICE_VARIABLES = ["DATABASE_URL", "STORAGE_S3_ENDPOINT", "SMTP_HOST", "E2E_MAILPIT_URL"];

step("Environment (.env)");
if (existsSync(".env")) {
    console.log("  .env already exists — kept as is");
} else {
    copyFileSync(".env.example", ".env");
    console.log("  created .env from .env.example");
    if (servicesHost !== "localhost") {
        const pattern = new RegExp(`^((?:${SERVICE_VARIABLES.join("|")})=.*)\\blocalhost\\b`, "gm");
        writeFileSync(".env", readFileSync(".env", "utf8").replace(pattern, `$1${servicesHost}`));
        console.log(`  services on the Docker host "${servicesHost}" (DOCKER_HOST): ${SERVICE_VARIABLES.join(", ")} point to it`);
    }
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
const mailUi = `http://${servicesHost}:${process.env.MAILPIT_UI_PORT ?? "8025"}`;
console.log(`
\u001b[32m✔ Ready.\u001b[0m

  npm run dev          ${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}
  Sign in as           ${process.env.SEED_ADMIN_EMAIL ?? "admin@example.com"} (password: SEED_ADMIN_PASSWORD in .env)
  API docs             /api-docs
  E-mails sent (dev)   ${skipDocker ? "your SMTP server" : mailUi}
  Before committing    npm run check && npm run test:e2e
`);
