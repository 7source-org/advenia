// Initial data: `npm run db:seed` (also runs after `prisma migrate reset`).
// Idempotent — can run many times without duplicating records. Runs outside the app: .env is loaded by the
// seed command (prisma.config.ts).

import { faker } from "@faker-js/faker";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

/** The first admin of the installation (SEED_ADMIN_*). Always ends up as an active admin with a verified e-mail. */
async function seedAdmin() {
    const name = process.env.SEED_ADMIN_NAME ?? "Administrator";
    const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (!email || !password) {
        logger.warn("SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD not set — admin not created");
        return;
    }

    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
        await db.user.update({ where: { id: existing.id }, data: { role: "admin", banned: false, emailVerified: true } });
        logger.info({ email }, "admin already exists (role ensured)");
        return;
    }

    // Through Better Auth, so the password gets the same hash used at sign-in (works with sign-up closed too)
    const { user } = await auth.api.createUser({ body: { name, email, password, role: "admin" } });
    await db.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    logger.info({ email }, "admin created");
}

/** SEED_SAMPLE_USERS=<n>: realistic fake users for development (deterministic, so re-running doesn't add more). */
async function seedSampleUsers() {
    const count = Number(process.env.SEED_SAMPLE_USERS ?? 0);
    if (!count) return;

    faker.seed(42);
    const users = Array.from({ length: count }, (_, index) => {
        const firstName = faker.person.firstName();
        const lastName = faker.person.lastName();
        return {
            id: `sample-user-${index + 1}`,
            name: `${firstName} ${lastName}`,
            email: faker.internet.email({ firstName, lastName, provider: "example.com" }).toLowerCase(),
            emailVerified: true,
            role: index % 10 === 0 ? "admin" : "user",
            banned: index % 15 === 7,
            createdAt: faker.date.past({ years: 2 }),
        };
    });
    // Sample users have no password (they can't sign in) — they exist to fill lists, filters and pagination
    const { count: created } = await db.user.createMany({ data: users, skipDuplicates: true });
    logger.info({ created, requested: count }, "sample users");
}

async function main() {
    await seedAdmin();
    await seedSampleUsers();
}

main()
    .catch((error) => {
        logger.error({ err: error }, "seed failed");
        process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
