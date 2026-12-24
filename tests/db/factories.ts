import { randomUUID } from "node:crypto";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { addAssignment, publishSchedule, respondToAssignment } from "@/features/schedules/service";
import { createService } from "@/features/services/service";
import { type Actor, auth, sessionActor } from "@/lib/auth";
import type { Role } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import type { JobName, JobPayloads } from "@/lib/jobs/definitions";

// Builders for service tests: rows go straight to the database (fast, no e-mails, no audit), so a test states only
// the data its rule depends on.

let sequence = 0;

export type LoginOverrides = { name?: string; email?: string; role?: Role };

/** A login (Better Auth user), active and verified, with its Person (`personId`). */
export async function createLogin({ name, email, role = "user" }: LoginOverrides = {}) {
    sequence += 1;
    const login = await db.user.create({
        data: {
            id: randomUUID(),
            name: name ?? `Login ${sequence}`,
            email: (email ?? `login-${sequence}-${randomUUID().slice(0, 8)}@example.com`).toLowerCase(),
            emailVerified: true,
            role,
        },
    });
    // Every login has its Person (ADR 0005), as Better Auth's user-creation hook makes it
    const person = await db.person.create({ data: { userId: login.id }, select: { id: true } });
    return { ...login, personId: person.id };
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

/** A session with a persisted device for sign-out and revocation tests. */
export async function signedInDevice(login: { id: string; role?: string | null }) {
    const session = await db.session.create({
        data: { id: randomUUID(), userId: login.id, token: randomUUID(), expiresAt: new Date(Date.now() + 60000) },
        select: { id: true },
    });
    return sessionActor(login, session.id);
}

/** The actor of a signed-in session of this login (every API scope). */
export const actorFor = (login: { id: string; role?: string | null }): Actor => sessionActor(login);

/**
 * The actor of one of this login's API keys, as `getRequestActor` builds it. The scope itself (read = GET and the people searches) is
 * checked by `apiHandler` before any service runs; services see whose key it is and act with that login's standing.
 */
export const apiKeyActorFor = (login: { id: string; role?: string | null }, scopes: Actor["scopes"] = ["read", "write"]): Actor => ({
    ...sessionActor(login),
    via: "apiKey",
    apiKeyId: randomUUID(),
    scopes,
});

/** Jobs a service enqueued during the test (e.g. "email.send"), oldest first. */
export async function queuedJobs<N extends JobName>(name: N): Promise<JobPayloads[N][]> {
    const exists = await db.$queryRaw<{ exists: boolean }[]>`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`;
    if (!exists[0]?.exists) return [];
    const rows = await db.$queryRaw<{ data: JobPayloads[N] }[]>`
        SELECT data FROM pgboss.job WHERE name = ${name} ORDER BY created_on, id`;
    return rows.map((row) => row.data);
}

let churchSequence = 0;

export type ChurchOverrides = Partial<{
    name: string;
    slug: string;
    country: string;
    timeZone: string;
    defaultLanguage: string;
    active: boolean;
}>;

/** A Church, active unless told otherwise, with no Link (add them with `linkLogin`). */
export async function createChurchRow(overrides: ChurchOverrides = {}) {
    churchSequence += 1;
    return db.church.create({
        data: {
            name: `Church ${churchSequence}`,
            slug: `church-${churchSequence}-${randomUUID().slice(0, 8)}`,
            country: "BR",
            timeZone: "America/Sao_Paulo",
            defaultLanguage: "pt-BR",
            ...overrides,
        },
    });
}

/** A Church with its own administrator and the context that administrator uses for service calls. */
export async function administeredChurch(overrides: ChurchOverrides = {}) {
    const church = await createChurchRow(overrides);
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

/** An inactive Link records when and why, as an administrator's deactivation leaves it. */
const inactiveSince = (active: boolean) => (active ? {} : { deactivatedAt: new Date(), deactivationCause: "administrator" });

/** Ties a login to a Church: an active Link without the Church administrator role unless told otherwise. */
export async function linkLogin(
    login: { id: string },
    church: { id: string },
    { active = true, churchAdministrator = false }: { active?: boolean; churchAdministrator?: boolean } = {},
) {
    const person = await db.person.findUniqueOrThrow({ where: { userId: login.id }, select: { id: true } });
    return db.link.create({ data: { personId: person.id, churchId: church.id, active, churchAdministrator, ...inactiveSince(active) } });
}

/** A Ministry of the Church, as `createMinistry` leaves it, for tests about the marks on it (not the Ministry rules). */
export const ministryRow = (church: { id: string }, name: string) =>
    db.ministry.create({ data: { churchId: church.id, name, nameKey: name.toLowerCase(), icon: "audio-lines", color: "blue" } });

/** Deactivates a Link directly, for tests about something else (the rule itself is `updatePerson`'s). */
export const deactivateLink = (link: { id: string }) =>
    db.link.update({ where: { id: link.id }, data: { active: false, ...inactiveSince(false) } });

/** Deactivates a Church (until deactivating Churches goes through its service). */
export const deactivateChurchRow = (church: { id: string }) => db.church.update({ where: { id: church.id }, data: { active: false } });

export type PersonOverrides = Partial<{
    name: string;
    email: string | null;
    phone: string | null;
    active: boolean;
    guest: boolean;
    guestFrom: string | null;
    churchOffice: string | null;
    notes: string | null;
    language: string | null;
}>;

/** A Person without a login, registered in a Church (its Person and active Link), as `registerPerson` leaves it. */
export async function personWithoutLogin(church: { id: string }, overrides: PersonOverrides = {}) {
    sequence += 1;
    const { active = true, guest = false, guestFrom = null, churchOffice = null, notes = null, ...identity } = overrides;
    const person = await db.person.create({
        data: {
            name: identity.name ?? `Person ${sequence}`,
            email: identity.email ?? null,
            phone: identity.phone ?? null,
            language: identity.language ?? null,
        },
    });
    const link = await db.link.create({
        data: { personId: person.id, churchId: church.id, active, guest, guestFrom, churchOffice, notes, ...inactiveSince(active) },
    });
    return { person, link };
}

/** A password login without a session, for testing the sign-in flow itself. */
export async function passwordLogin(
    credentials: { name: string; email: string; password: string },
    { emailVerified = true, twoFactorEnabled = false } = {},
) {
    const { user } = await auth.api.createUser({ body: { ...credentials, role: "user", data: { emailVerified, twoFactorEnabled } } });
    return user;
}

/**
 * A login with a password (its e-mail verified unless told otherwise), signed in through Better Auth: its actor and the request headers carrying its session
 * cookie, for services that hand the session on to Better Auth (changing the e-mail).
 */
export async function signedInLogin({ name = "Signed In", email, verified = true }: { name?: string; email: string; verified?: boolean }) {
    const password = "a-long-password";
    const { user } = await auth.api.createUser({ body: { name, email, password, role: "user" } });
    await db.user.update({ where: { id: user.id }, data: { emailVerified: verified } });
    const { headers: answer } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
    const cookie = answer
        .getSetCookie()
        .map((setCookie) => setCookie.split(";")[0])
        .join("; ");
    const headers = new Headers({ cookie });
    const session = await auth.api.getSession({ headers });
    const person = await db.person.findUniqueOrThrow({ where: { userId: user.id }, select: { id: true } });
    return { login: { ...user, personId: person.id }, actor: sessionActor(user, session!.session.id), headers };
}

/** Many unrequested people for tests of bounded background work; built with two statements. */
export async function personsWithoutLogin(church: { id: string }, identities: { name: string; email: string }[]) {
    const people = await db.person.createManyAndReturn({ data: identities, select: { id: true } });
    await db.link.createMany({ data: people.map((person) => ({ personId: person.id, churchId: church.id })) });
    return people;
}

/** Writes the time columns available to a release before Service rule versions were tracked. */
export async function writeLegacyServiceStart(id: string, startTime: string, startsAt: Date) {
    await db.service.update({ where: { id }, data: { startTime, startsAt } });
}

/**
 * An Unavailability written straight to the database (past ones included, which the service refuses): the person's own
 * when given `personId`, a Church's when given `linkId`. All day unless hours are given.
 */
export const unavailabilityRow = (
    owner: { personId: string } | { linkId: string },
    {
        kind = "dates",
        startDate,
        endDate = null,
        weekday = null,
        startTime = null,
        endTime = null,
        reason = null,
    }: {
        kind?: "dates" | "weekly";
        startDate: string;
        endDate?: string | null;
        weekday?: number | null;
        startTime?: string | null;
        endTime?: string | null;
        reason?: string | null;
    },
) =>
    db.unavailability.create({
        data: {
            ...owner,
            kind,
            startDate: new Date(`${startDate}T00:00:00Z`),
            endDate: endDate === null ? null : new Date(`${endDate}T00:00:00Z`),
            weekday,
            startTime,
            endTime,
            reason,
        },
    });

export type PublishedScheduleInput = {
    ministryId: string;
    /** The Positions of the Ministry at this Service, each with its Coverage target (the Position's default if left out) */
    positions: { positionId: string; coverage?: number }[];
    /** Who is assigned where, in order */
    assignments?: { personId: string; positionId: string }[];
};

/**
 * A dated Service with one published Schedule per Ministry given, built through the services as a Church
 * administrator leaves them (Assignments start Pending). `assignmentOf(ministryId, personId)` finds an Assignment back,
 * with what answering it needs.
 */
export async function publishedService(
    context: ChurchContext,
    {
        name,
        localDate,
        startTime = "09:00",
        endTime = "11:00",
        schedules,
    }: { name?: string; localDate: string; startTime?: string; endTime?: string; schedules: PublishedScheduleInput[] },
) {
    sequence += 1;
    const service = await createService(context, {
        name: name ?? `Service ${sequence}`,
        localDate,
        startTime,
        endTime,
        endsNextDay: false,
        ministries: schedules.map(({ ministryId, positions }) => ({
            ministryId,
            positions: positions.map(({ positionId, coverage }) => ({
                positionId,
                ...(coverage !== undefined && { coverageOverride: coverage }),
            })),
        })),
    });
    const published = new Map<string, Awaited<ReturnType<typeof publishSchedule>>>();
    for (const { ministryId, assignments = [] } of schedules) {
        const key = { serviceId: service.id, ministryId };
        for (const assignment of assignments) await addAssignment(context, key, assignment);
        published.set(ministryId, await publishSchedule(context, key));
    }
    const assignmentOf = (ministryId: string, personId: string, positionId?: string) => {
        const schedule = published.get(ministryId)!;
        const assignment = schedule.positions
            .filter((position) => positionId === undefined || position.positionId === positionId)
            .flatMap((position) => position.assignments)
            .find((entry) => entry.person?.personId === personId);
        if (!assignment) throw new Error(`No Assignment of ${personId} in ${ministryId}`);
        return { key: { serviceId: service.id, ministryId }, id: assignment.id, publishedAt: schedule.publishedAt!.toISOString() };
    };
    return { service, assignmentOf };
}

/** Answers an Assignment as its person does (`context` is theirs). */
export const answer = (
    context: ChurchContext,
    assignment: { key: { serviceId: string; ministryId: string }; id: string; publishedAt: string },
    response: "confirm" | "decline",
) => respondToAssignment(context, assignment.key, assignment.id, { response, publishedAt: assignment.publishedAt });

/** An existing session for a login whose only sign-in method is a web provider. */
export async function providerOnlyLogin(email: string) {
    const device = await signedInLogin({ email });
    await db.account.updateMany({
        where: { userId: device.login.id, providerId: "credential" },
        data: { providerId: "google", password: null },
    });
    await db.user.update({ where: { id: device.login.id }, data: { locale: "es-419" } });
    return device;
}

/** The Services of a Church as a replica with older time zone rules leaves them: the next read corrects their hours. */
export async function outdateServiceHours(church: { id: string }) {
    await db.service.updateMany({ where: { churchId: church.id }, data: { timeRulesVersion: null } });
}
