import { randomUUID } from "node:crypto";
import { type Actor, sessionActor } from "@/lib/auth";
import type { Role } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import type { JobName, JobPayloads } from "@/lib/jobs/definitions";

// Builders for service tests: rows go straight to the database (fast, no e-mails, no audit), so a test states only
// the data its rule depends on.

let sequence = 0;

export type LoginOverrides = { name?: string; email?: string; role?: Role; active?: boolean; locale?: string };

/** A login (Better Auth user), active and verified unless told otherwise. */
export async function createLogin({ name, email, role = "user", active = true, locale }: LoginOverrides = {}) {
    sequence += 1;
    return db.user.create({
        data: {
            id: randomUUID(),
            name: name ?? `Person ${sequence}`,
            email: (email ?? `person-${sequence}-${randomUUID().slice(0, 8)}@example.com`).toLowerCase(),
            emailVerified: true,
            role,
            banned: !active,
            locale,
        },
    });
}

/** An Instance administrator (the global `admin` role) and the actor acting as them. */
export async function instanceAdministrator(overrides: Omit<LoginOverrides, "role"> = {}) {
    const login = await createLogin({ ...overrides, role: "admin" });
    return { login, actor: actorFor(login) };
}

/** A login without any global role and the actor acting as them. */
export async function regularLogin(overrides: Omit<LoginOverrides, "role"> = {}) {
    const login = await createLogin({ ...overrides, role: "user" });
    return { login, actor: actorFor(login) };
}

/** The actor of a signed-in session of this login (every API scope). */
export const actorFor = (login: { id: string; role?: string | null }): Actor => sessionActor(login);

/** Jobs a service enqueued during the test (e.g. "email.send"), oldest first. */
export async function queuedJobs<N extends JobName>(name: N): Promise<JobPayloads[N][]> {
    const exists = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`;
    if (!exists[0]?.exists) return [];
    const rows = await db.$queryRaw<{ data: JobPayloads[N] }[]>`
        SELECT data FROM pgboss.job WHERE name = ${name} ORDER BY created_on, id`;
    return rows.map((row) => row.data);
}
