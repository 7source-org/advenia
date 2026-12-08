// Initial data: `npm run db:seed` (also runs after `prisma migrate reset`).
// Idempotent — can run many times without duplicating records. Runs outside the app: .env is loaded by the
// seed command (prisma.config.ts).

import { randomBytes, randomUUID } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { faker } from "@faker-js/faker";
import { suggestSlug } from "@/features/churches/slug";
import { MINISTRY_CATALOG_KEYS } from "@/features/ministries/schemas";
import { addCatalogMinistries } from "@/features/ministries/service";
import { INVITATION_DAYS } from "@/features/persons/schemas";
import { resolveChurchContext } from "@/features/churches/service";
import { createLoginPerson, hashInvitationToken } from "@/features/persons/service";
import { addAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService } from "@/features/services/service";
import { sanitizeNoticeHtml } from "@/features/privacy/notice-html";
import { readyTextFor } from "@/features/privacy/ready-texts";
import { DEFAULT_RETENTION_MONTHS, noticeTextsSchema } from "@/features/privacy/schemas";
import { isLocale } from "@/i18n/config";
import { auth, sessionActor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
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
        await createLoginPerson(existing.id);
        logger.info({ email }, "admin already exists (role ensured)");
        return;
    }

    // Through Better Auth, so the password gets the same hash used at sign-in (works with sign-up closed too)
    const { user } = await auth.api.createUser({ body: { name, email, password, role: "admin" } });
    await db.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    logger.info({ email }, "admin created");
}

/**
 * SEED_CHURCH_NAME (+ SEED_CHURCH_SLUG/COUNTRY/TIMEZONE/LANGUAGE): the first Church, with the seeded admin as its Church
 * administrator. Without it, the Instance administrator creates the first Church from the empty Church list.
 */
async function seedChurch() {
    const name = process.env.SEED_CHURCH_NAME?.trim();
    if (!name) return;
    const slug = process.env.SEED_CHURCH_SLUG?.trim() || suggestSlug(name);
    const settings = {
        name,
        country: process.env.SEED_CHURCH_COUNTRY?.trim() || "US",
        timeZone: process.env.SEED_CHURCH_TIMEZONE?.trim() || process.env.APP_DEFAULT_TIMEZONE || "UTC",
        defaultLanguage: process.env.SEED_CHURCH_LANGUAGE?.trim() || process.env.APP_DEFAULT_LOCALE || "en",
    };
    const church = await db.church.upsert({
        where: { slug },
        create: { slug, ...settings },
        update: {},
        select: { id: true, defaultLanguage: true },
    });
    await seedDefaultMinistries(church);

    const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
    const admin = email && (await db.user.findUnique({ where: { email }, select: { id: true } }));
    if (admin) {
        const personId = await createLoginPerson(admin.id);
        await db.link.upsert({
            where: { personId_churchId: { personId, churchId: church.id } },
            create: { personId, churchId: church.id, churchAdministrator: true },
            update: { active: true, churchAdministrator: true },
        });
    }
    logger.info({ slug }, "church ensured");
}

/** A Church the seed creates starts like one created in the app: with the eight default Ministries (once). */
async function seedDefaultMinistries(church: { id: string; defaultLanguage: string }) {
    const defaultLanguage = church.defaultLanguage;
    if (!isLocale(defaultLanguage)) throw new Error(`Unknown default language "${defaultLanguage}" (SEED_CHURCH_LANGUAGE?)`);
    if (await db.ministry.count({ where: { churchId: church.id } })) return;
    await db.$transaction((tx) => addCatalogMinistries(tx, { id: church.id, defaultLanguage }, null, MINISTRY_CATALOG_KEYS));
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
    // Rows written straight to the database skip Better Auth's hook: every login still gets its Person (ADR 0005)
    await db.person.createMany({ data: users.map(({ id }) => ({ userId: id })), skipDuplicates: true });
    logger.info({ created, requested: count }, "sample users");
}

/** With sample users (development): a few demo Churches with them linked across, so the Church switcher has a use. */
async function seedDemoChurches() {
    const count = Number(process.env.SEED_SAMPLE_USERS ?? 0);
    if (!count) return;

    const demos = [
        { slug: "demo-central", name: "Demo Central", country: "BR", timeZone: "America/Sao_Paulo", defaultLanguage: "pt-BR" },
        { slug: "demo-vila-nova", name: "Demo Vila Nova", country: "BR", timeZone: "America/Sao_Paulo", defaultLanguage: "pt-BR" },
        { slug: "demo-nairobi", name: "Demo Nairobi", country: "KE", timeZone: "Africa/Nairobi", defaultLanguage: "en" },
    ];
    const churches = await Promise.all(
        demos.map(({ slug, ...settings }) =>
            db.church.upsert({
                where: { slug },
                create: { slug, ...settings },
                update: {},
                select: { id: true, slug: true, name: true, country: true, defaultLanguage: true },
            }),
        ),
    );
    for (const church of churches) await seedDefaultMinistries(church);

    // Each sample user serves one Church, every fifth a second one too; the first of each Church administers it
    const persons = new Map(
        (await db.person.findMany({ where: { userId: { startsWith: "sample-user-" } }, select: { id: true, userId: true } })).map(
            ({ id, userId }) => [userId!, id],
        ),
    );
    const links = Array.from({ length: count }, (_, index) => {
        const personId = persons.get(`sample-user-${index + 1}`)!;
        const home = churches[index % churches.length]!;
        const second = churches[(index + 1) % churches.length]!;
        return [
            { personId, churchId: home.id, churchAdministrator: index < churches.length },
            ...(index % 5 === 0 ? [{ personId, churchId: second.id }] : []),
        ];
    }).flat();
    // The seeded login can open and administer the two demo Churches used by the dashboards.
    const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
    const admin = email && (await db.user.findUnique({ where: { email }, select: { id: true } }));
    if (admin) {
        const personId = await createLoginPerson(admin.id);
        links.push(...churches.slice(0, 2).map(({ id }) => ({ personId, churchId: id, churchAdministrator: true })));
    }

    const { count: created } = await db.link.createMany({ data: links, skipDuplicates: true });
    logger.info({ churches: churches.length, links: created }, "demo churches");
    for (const church of churches) await seedDemoLeaders(church);
    for (const church of churches) await seedDemoPersons(church);
    for (const church of churches) await seedDemoInvitations(church);
    for (const church of churches) await seedDemoServing(church);
    // After the serving marks, so the active Link left in "No Ministry" stays there
    for (const church of churches) await seedDemoInactive(church);
    await seedDemoPrivacy(churches[0]!);
    await seedDemoUnavailabilities(churches[0]!);
    await seedDemoConflicts(churches[0]!);
    await seedDemoSwaps(churches[0]!);
    if (admin) {
        for (const [index, church] of churches.slice(0, 2).entries()) {
            await db.link.updateMany({
                where: { churchId: church.id, active: true, person: { userId: admin.id } },
                data: { churchAdministrator: true },
            });
            await seedDemoHome(church, admin.id, index === 0);
        }
    }
}

/** An imminent live roster, a Draft and a Service needing time review for the demo dashboards. */
async function seedDemoHome(church: { id: string }, adminId: string, withAttention: boolean) {
    const login = await db.user.findUniqueOrThrow({ where: { id: adminId }, select: { id: true, role: true } });
    const context = await resolveChurchContext(sessionActor(login), { id: church.id });
    const own = context.link;
    if (!context.church.active || !own) return;

    const now = new Date();
    const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(context.church.timeZone).toPlainDate();
    const ministry = await db.ministry.findFirst({
        where: { churchId: church.id, ...notDeleted },
        orderBy: { nameKey: "asc" },
        select: { id: true, name: true },
    });
    if (!ministry) return;
    const dashboardName = "Culto de comunhão (demo)";
    const positionId = implicitPositionId(ministry.id);
    const plan = [{ ministryId: ministry.id, positions: [{ positionId, coverageOverride: withAttention ? 5 : 1 }] }];
    const service =
        (await db.service.findFirst({
            where: {
                churchId: church.id,
                name: dashboardName,
                startsAt: { gt: now },
                ...notDeleted,
                cancelledAt: null,
                pausedAt: null,
            },
            orderBy: { startsAt: "asc" },
            select: { id: true, name: true, localDate: true, startsAt: true, endsAt: true, timeZone: true },
        })) ??
        (await createService(context, {
            name: dashboardName,
            localDate: today.add({ days: 1 }).toString(),
            startTime: "10:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: plan,
        }));

    const peers = withAttention
        ? await db.link.findMany({
              where: { churchId: church.id, active: true, id: { not: own.id } },
              select: { id: true, personId: true, consentState: true },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          })
        : [];
    const [confirmed, declined] = peers.filter(({ consentState }) => consentState === "given");
    const awaiting = peers.find(({ consentState }) => consentState === "notRequested" || consentState === "pending");
    const publishedAt = now;
    await db.$transaction(async (tx) => {
        if (
            await tx.schedule.findFirst({
                where: { serviceId: service.id, ministryId: ministry.id, ...notDeleted },
                select: { id: true },
            })
        )
            return;

        await tx.link.update({ where: { id: own.id }, data: { consentState: "given", consentDate: publishedAt, consentVersion: 1 } });
        const roster = await tx.schedule.create({
            data: {
                ministryId: ministry.id,
                serviceId: service.id,
                status: "published",
                publishedAt,
                publishedById: adminId,
                confirmationDeadlineDate: withAttention ? today.subtract({ days: 1 }).toString() : null,
                publishedPositions: [{ positionId, name: null, target: withAttention ? 5 : 1 }],
                assignments: {
                    create: [
                        { linkId: own.id, positionId, status: "pending" },
                        ...(confirmed
                            ? [{ linkId: confirmed.id, positionId, status: "confirmed", respondedAt: publishedAt } as const]
                            : []),
                        ...(declined ? [{ linkId: declined.id, positionId, status: "declined", respondedAt: publishedAt } as const] : []),
                        ...(awaiting ? [{ linkId: awaiting.id, positionId, status: "pending" } as const] : []),
                    ],
                },
            },
            select: { assignments: { where: { ...notDeleted, linkId: own.id }, select: { id: true }, take: 1 } },
        });
        if (!withAttention) return;
        await tx.ministryLeader.createMany({ data: { ministryId: ministry.id, linkId: own.id }, skipDuplicates: true });
        await tx.unavailability.create({
            data: {
                linkId: own.id,
                kind: "dates",
                startDate: new Date(`${service.localDate}T00:00:00Z`),
                endDate: new Date(`${service.localDate}T00:00:00Z`),
                reason: "Compromisso pessoal (demo)",
            },
        });
        if (!service.startsAt || !service.endsAt) throw new Error("Expected resolved demonstration Service hours");
        const assignmentId = roster.assignments[0]!.id;
        const notification = await tx.notification.create({
            data: {
                churchId: church.id,
                personId: own.personId,
                kind: "assignments",
                locale: context.church.defaultLanguage,
                content: {
                    church: { name: context.church.name, slug: context.church.slug },
                    assignments: [
                        {
                            assignmentId,
                            service: service.name,
                            ministry: ministry.name,
                            position: null,
                            startsAt: service.startsAt.toISOString(),
                            endsAt: service.endsAt.toISOString(),
                            timeZone: service.timeZone,
                            change: "added",
                        },
                    ],
                },
                ministryIds: [ministry.id],
                deliveries: { create: { channel: "email", status: "failed", attempts: 3, error: "Sample delivery failure" } },
            },
            select: { id: true },
        });
        await tx.communicatedAssignment.create({
            data: {
                assignmentId,
                personId: own.personId,
                positionId,
                status: "pending",
                startsAt: service.startsAt,
                endsAt: service.endsAt,
                notificationId: notification.id,
                communicatedAt: publishedAt,
            },
        });
    });

    if (!withAttention) return;
    const other = await db.ministry.findFirst({
        where: { churchId: church.id, id: { not: ministry.id }, ...notDeleted },
        orderBy: { nameKey: "desc" },
        select: { id: true },
    });
    if (!other) return;
    const otherPosition = implicitPositionId(other.id);
    const reviewName = "Culto com horário em revisão (demo)";
    const reviewDate = Temporal.PlainDate.from(service.localDate).add({ days: 2 }).toString();
    const review =
        (await db.service.findFirst({
            where: { churchId: church.id, name: reviewName, localDate: reviewDate, ...notDeleted, cancelledAt: null, pausedAt: null },
            select: { id: true, endsAt: true },
        })) ??
        (await createService(context, {
            name: reviewName,
            localDate: reviewDate,
            startTime: "18:00",
            endTime: "19:00",
            endsNextDay: false,
            ministries: [...plan, { ministryId: other.id, positions: [{ positionId: otherPosition, coverageOverride: 2 }] }],
        }));
    const key = { serviceId: review.id, ministryId: other.id };
    if (!(await db.schedule.findFirst({ where: { ...key, ...notDeleted }, select: { id: true } }))) {
        await addAssignment(context, key, { personId: awaiting?.personId ?? own.personId, positionId: otherPosition });
    }
    if (review.endsAt) {
        await db.service.update({
            where: { id: review.id, ...notDeleted },
            data: { endsAt: null, endTimeOutOfOrder: true, timeRulesWrittenAt: new Date() },
        });
    }
}

/**
 * Demo Pending Swap and Handover requests in the first demo Church (once), involving the seeded admin (when present)
 * and sample users so `/demo-central/swaps` immediately shows both received and sent Pending requests.
 */
async function seedDemoSwaps(church: { id: string }) {
    if (await db.swapRequest.count({ where: { churchId: church.id } })) return;
    const ministry = await db.ministry.findFirst({
        where: { churchId: church.id, ...notDeleted },
        select: { id: true },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    });
    const adminUser = await db.user.findUnique({ where: { id: "sample-user-1" }, select: { id: true, role: true } });
    if (!ministry || !adminUser) return;

    const links = await db.link.findMany({
        where: { churchId: church.id, active: true, person: { userId: { not: null } } },
        select: { id: true, personId: true, person: { select: { userId: true } } },
        orderBy: { createdAt: "asc" },
        take: 10,
    });
    const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
    const seedAdmin = email ? await db.user.findUnique({ where: { email }, select: { id: true, role: true } }) : null;
    const primaryLink = links.find((l) => l.person.userId === seedAdmin?.id) ?? links[1];
    const peer1Link = links.find((l) => l.person.userId === adminUser.id && l.id !== primaryLink?.id) ?? links[0];
    const peer2Link = links.find((l) => l.id !== primaryLink?.id && l.id !== peer1Link?.id);
    if (!primaryLink || !peer1Link || !peer2Link) return;

    const participantLinks = [primaryLink, peer1Link, peer2Link];
    await db.link.updateMany({
        where: { id: { in: participantLinks.map(({ id }) => id) }, consentState: { not: "given" } },
        data: { consentState: "given", consentDate: new Date(), consentVersion: 1 },
    });
    await db.ministryPerson.createMany({
        data: participantLinks.map(({ id }) => ({ ministryId: ministry.id, linkId: id })),
        skipDuplicates: true,
    });

    const positionId = implicitPositionId(ministry.id);
    const adminContext = await resolveChurchContext(sessionActor(adminUser), { id: church.id });
    const [svc1, svc2, svc3] = await Promise.all([
        createService(adminContext, {
            name: "Culto de sábado — semana 1 (demo)",
            localDate: daysFromToday(14).toISOString().slice(0, 10),
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
        }),
        createService(adminContext, {
            name: "Culto de sábado — semana 2 (demo)",
            localDate: daysFromToday(21).toISOString().slice(0, 10),
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
        }),
        createService(adminContext, {
            name: "Culto de quarta (demo)",
            localDate: daysFromToday(18).toISOString().slice(0, 10),
            startTime: "19:30",
            endTime: "21:00",
            endsNextDay: false,
            ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
        }),
    ]);

    const publishedAt = new Date();
    const publishedPositions = [{ positionId, name: null, target: 1 }];
    const makePublishedAssignment = async (serviceId: string, linkId: string) => {
        const schedule = await db.schedule.create({
            data: {
                serviceId,
                ministryId: ministry.id,
                status: "published",
                publishedAt,
                publishedPositions,
                publishedById: adminUser.id,
            },
            select: { id: true },
        });
        return db.assignment.create({
            data: { scheduleId: schedule.id, linkId, positionId, status: "confirmed", respondedAt: publishedAt },
            select: { id: true },
        });
    };

    const [peer1Assign, primaryAssignSwap, primaryAssignHandover] = await Promise.all([
        makePublishedAssignment(svc1.id, peer1Link.id),
        makePublishedAssignment(svc2.id, primaryLink.id),
        makePublishedAssignment(svc3.id, primaryLink.id),
    ]);

    // Historical demo Service + Assignments for accepted, refused, withdrawn and void records
    const histSvc = await createService(adminContext, {
        name: "Culto de sábado — histórico (demo)",
        localDate: daysFromToday(28).toISOString().slice(0, 10),
        startTime: "09:00",
        endTime: "11:00",
        endsNextDay: false,
        ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
    });
    const histSchedule = await db.schedule.create({
        data: {
            serviceId: histSvc.id,
            ministryId: ministry.id,
            status: "published",
            publishedAt,
            publishedPositions,
            publishedById: adminUser.id,
        },
        select: { id: true },
    });
    const resolvedAt = new Date(publishedAt.getTime() - 2 * 60 * 60 * 1000);
    const oldAcceptedAssign = await db.assignment.create({
        data: {
            scheduleId: histSchedule.id,
            linkId: primaryLink.id,
            positionId,
            status: "confirmed",
            respondedAt: resolvedAt,
            deletedAt: resolvedAt,
        },
        select: { id: true },
    });
    const newAcceptedAssign = await db.assignment.create({
        data: {
            scheduleId: histSchedule.id,
            linkId: peer1Link.id,
            positionId,
            status: "confirmed",
            respondedAt: resolvedAt,
        },
        select: { id: true },
    });
    const peer2HistAssign = await db.assignment.create({
        data: {
            scheduleId: histSchedule.id,
            linkId: peer2Link.id,
            positionId,
            status: "confirmed",
            respondedAt: resolvedAt,
        },
        select: { id: true },
    });

    // Ensure the Pending received Swap for primaryLink (svc1, 14 days out) shows an incoming Conflict warning
    const conflictDay = daysFromToday(14);
    const hasConflictUnav = await db.unavailability.count({
        where: { linkId: primaryLink.id, startDate: conflictDay },
    });
    if (!hasConflictUnav) {
        await db.unavailability.create({
            data: {
                linkId: primaryLink.id,
                kind: "dates",
                startDate: conflictDay,
                reason: "Compromisso familiar (demo)",
            },
        });
    }

    await db.swapRequest.createMany({
        data: [
            {
                churchId: church.id,
                ministryId: ministry.id,
                kind: "swap",
                status: "pending",
                requesterLinkId: peer1Link.id,
                recipientLinkId: primaryLink.id,
                requesterAssignmentId: peer1Assign.id,
                targetAssignmentId: primaryAssignSwap.id,
                reason: "Viagem marcada neste sábado, podemos trocar de semana?",
            },
            {
                churchId: church.id,
                ministryId: ministry.id,
                kind: "handover",
                status: "pending",
                requesterLinkId: primaryLink.id,
                recipientLinkId: peer2Link.id,
                requesterAssignmentId: primaryAssignHandover.id,
                reason: "Compromisso no trabalho na quarta à noite.",
            },
            {
                churchId: church.id,
                ministryId: ministry.id,
                kind: "handover",
                status: "accepted",
                requesterLinkId: primaryLink.id,
                recipientLinkId: peer1Link.id,
                requesterAssignmentId: oldAcceptedAssign.id,
                resultRecipientAssignmentId: newAcceptedAssign.id,
                resolvedAt,
            },
            {
                churchId: church.id,
                ministryId: ministry.id,
                kind: "handover",
                status: "refused",
                requesterLinkId: primaryLink.id,
                recipientLinkId: peer2Link.id,
                requesterAssignmentId: primaryAssignHandover.id,
                resolvedAt,
            },
            {
                churchId: church.id,
                ministryId: ministry.id,
                kind: "handover",
                status: "withdrawn",
                requesterLinkId: peer1Link.id,
                recipientLinkId: primaryLink.id,
                requesterAssignmentId: newAcceptedAssign.id,
                resolvedAt,
            },
            {
                churchId: church.id,
                ministryId: ministry.id,
                kind: "handover",
                status: "void",
                voidReason: "positionAlreadyFilled",
                requesterLinkId: peer2Link.id,
                recipientLinkId: primaryLink.id,
                requesterAssignmentId: peer2HistAssign.id,
                resolvedAt,
            },
        ],
    });
    logger.info({ churchId: church.id }, "demo swaps");
}

/**
 * A demo Service in the first demo Church (once) whose Draft Schedules, in two Ministries, both assign the first sample
 * user while their family trip makes them unavailable: an Unavailability Conflict and a double booking, built through
 * the services as its administrator would.
 */
async function seedDemoConflicts(church: { id: string }) {
    const name = "Culto com conflitos (demo)";
    if (await db.service.count({ where: { churchId: church.id, name, ...notDeleted } })) return;
    const [admin, first] = await Promise.all([
        db.user.findUnique({ where: { id: "sample-user-1" }, select: { id: true, role: true } }),
        db.person.findUnique({ where: { userId: "sample-user-1" }, select: { id: true } }),
    ]);
    const ministries = await db.ministry.findMany({
        where: { churchId: church.id, ...notDeleted },
        select: { id: true },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
        take: 2,
    });
    if (!admin || !first || ministries.length < 2) return;
    const context = await resolveChurchContext(sessionActor(admin), { id: church.id });
    const service = await createService(context, {
        name,
        // Within the first sample user's family trip (from 10 to 17 days from today)
        localDate: daysFromToday(12).toISOString().slice(0, 10),
        startTime: "19:00",
        endTime: "21:00",
        endsNextDay: false,
        ministries: ministries.map(({ id }) => ({ ministryId: id, positions: [{ positionId: implicitPositionId(id) }] })),
    });
    for (const { id } of ministries) {
        await addAssignment(context, { serviceId: service.id, ministryId: id }, { personId: first.id, positionId: implicitPositionId(id) });
    }
    logger.info({ churchId: church.id, serviceId: service.id }, "demo conflicts");
}

/** A plain date `days` from today (UTC), as an Unavailability stores it. */
const daysFromToday = (days: number) => {
    const date = new Date();
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() + days);
    return date;
};

/**
 * Demo Unavailabilities (each part once): the first sample users' own, one of each shape (a range, one day within
 * hours, a weekday that repeats all day and one within hours), and two the first demo Church recorded (for the minor
 * without a login and for a sample user), relative to today so they are never past.
 */
async function seedDemoUnavailabilities(church: { id: string }) {
    const persons = await db.person.findMany({
        where: { userId: { in: ["sample-user-1", "sample-user-2", "sample-user-3", "sample-user-4"] } },
        select: { id: true },
        orderBy: { userId: "asc" },
    });
    if (persons.length < 4) return;
    const [first, second, third, fourth] = persons.map(({ id }) => id) as [string, string, string, string];
    if (!(await db.unavailability.count({ where: { personId: { in: [first, second, third, fourth] } } }))) {
        const { count } = await db.unavailability.createMany({
            data: [
                { personId: first, kind: "dates", startDate: daysFromToday(10), endDate: daysFromToday(17), reason: "Viagem em família" },
                { personId: second, kind: "dates", startDate: daysFromToday(5), startTime: "18:00", endTime: "22:00", reason: "Plantão" },
                { personId: third, kind: "weekly", weekday: 3, startDate: daysFromToday(0), reason: "Faculdade à noite" },
                {
                    personId: fourth,
                    kind: "weekly",
                    weekday: 6,
                    startDate: daysFromToday(0),
                    endDate: daysFromToday(60),
                    startTime: "08:00",
                    endTime: "12:00",
                },
            ],
        });
        logger.info({ unavailabilities: count }, "demo unavailabilities");
    }
    // Recorded by the Church, holding only there: told in person, or by the minor's Guardian
    if (await db.unavailability.count({ where: { link: { churchId: church.id } } })) return;
    const links = await db.link.findMany({
        where: { churchId: church.id, personId: { in: [`sample-minor-${church.id}`, first] } },
        select: { id: true, personId: true },
    });
    const { count } = await db.unavailability.createMany({
        data: links.map(({ id, personId }) =>
            personId === first
                ? { linkId: id, kind: "weekly" as const, weekday: 0, startDate: daysFromToday(0), startTime: "18:00", endTime: "21:00" }
                : {
                      linkId: id,
                      kind: "dates" as const,
                      startDate: daysFromToday(20),
                      endDate: daysFromToday(24),
                      reason: "Acampamento da escola",
                  },
        ),
    });
    logger.info({ churchId: church.id, unavailabilities: count }, "demo Church-recorded unavailabilities");
}

/**
 * Demo privacy (the first demo Church only): its Data protection contact set, as `updateChurch` stores it, and the
 * ready text published as the Privacy notice's version 1 by its first administrator, as `publishNotice` leaves it. The
 * other demo Churches keep neither, so their administrators see the privacy setup card.
 */
async function seedDemoPrivacy(church: { id: string; slug: string; name: string; country: string; defaultLanguage: string }) {
    await db.church.updateMany({
        where: { id: church.id, dataProtectionContactName: null },
        data: {
            dataProtectionContactName: "Secretaria da igreja",
            dataProtectionContactEmail: `privacidade.${church.slug}@example.com`,
            dataProtectionContactPhone: "+5511987650010",
        },
    });
    for (const state of ["notRequested", "pending", "expired", "given", "refused", "revoked"] as const) {
        const personId = `sample-consent-${church.id}-${state}`;
        await db.person.upsert({
            where: { id: personId },
            create: { id: personId, name: `Consent ${state}`, email: `${state}.${church.slug}@example.com` },
            update: {},
            select: { id: true },
        });
        const sentAt = new Date(Date.now() - (state === "expired" ? 31 : 1) * 86400000);
        await db.link.upsert({
            where: { personId_churchId: { personId, churchId: church.id } },
            create: {
                personId,
                churchId: church.id,
                consentState: state === "expired" ? "pending" : state,
                ...(["pending", "expired"].includes(state) && {
                    consentNonce: randomBytes(24).toString("hex"),
                    consentRecipient: `${state}.${church.slug}@example.com`,
                    consentSentAt: sentAt,
                    consentExpiresAt: new Date(sentAt.getTime() + 30 * 86400000),
                }),
                ...(["given", "revoked"].includes(state) && {
                    consentDate: new Date(),
                    consentVersion: 1,
                    consentLanguage: church.defaultLanguage,
                    consentGivenBy: "person",
                    consentChannel: "email",
                    consentManageNonce: randomBytes(24).toString("hex"),
                }),
                ...(["refused", "revoked"].includes(state) && {
                    active: false,
                    deactivatedAt: new Date(),
                    deactivationCause: state === "revoked" ? "consentRevoked" : "consentRefused",
                }),
            },
            update: {},
            select: { id: true },
        });
    }
    const minorId = `sample-minor-${church.id}`;
    await db.person.upsert({ where: { id: minorId }, create: { id: minorId, name: "Marina (menor)" }, update: {}, select: { id: true } });
    await db.link.upsert({
        where: { personId_churchId: { personId: minorId, churchId: church.id } },
        create: {
            personId: minorId,
            churchId: church.id,
            guardianName: "Renata",
            guardianEmail: `responsavel.${church.slug}@example.com`,
            consentState: "given",
            consentDate: new Date(),
            consentVersion: 1,
            consentLanguage: church.defaultLanguage,
            consentGivenBy: "guardian",
            consentChannel: "email",
            consentManageNonce: randomBytes(24).toString("hex"),
        },
        update: {},
        select: { id: true },
    });
    if (isLocale(church.defaultLanguage) && !(await db.privacyNoticeVersion.count({ where: { churchId: church.id } }))) {
        const readyText = readyTextFor({ ...church, defaultLanguage: church.defaultLanguage }, DEFAULT_RETENTION_MONTHS);
        const texts = { [readyText.locale]: sanitizeNoticeHtml(readyText.html) };
        const publisher = await db.link.findFirst({
            where: { churchId: church.id, churchAdministrator: true, active: true, person: { userId: { not: null } } },
            orderBy: { createdAt: "asc" },
            select: { person: { select: { userId: true } } },
        });
        await db.privacyNoticeDraft.upsert({
            where: { churchId: church.id },
            create: {
                churchId: church.id,
                texts,
                readyTextId: readyText.id,
                readyTextVersion: readyText.version,
                retentionMonths: DEFAULT_RETENTION_MONTHS,
            },
            // The draft stays as the published text, even if someone opened it before the seed ran
            update: { texts, readyTextId: readyText.id, readyTextVersion: readyText.version, retentionMonths: DEFAULT_RETENTION_MONTHS },
        });
        await db.privacyNoticeVersion.create({
            data: {
                churchId: church.id,
                number: 1,
                publishedById: publisher?.person.userId ?? null,
                texts,
                fromReadyText: true,
                retentionMonths: DEFAULT_RETENTION_MONTHS,
            },
        });
    }
    const first = await db.privacyNoticeVersion.findUnique({
        where: { churchId_number: { churchId: church.id, number: 1 } },
        select: { texts: true, retentionMonths: true, fromReadyText: true, publishedById: true },
    });
    const language = church.defaultLanguage;
    if (first && isLocale(language) && !(await db.privacyNoticeVersion.count({ where: { churchId: church.id, number: 2 } }))) {
        const summaries = {
            en: "Clarified how to manage consent.",
            "pt-BR": "Esclarecemos como gerenciar o consentimento.",
            "es-419": "Aclaramos cómo administrar el consentimiento.",
        };
        const additions = {
            en: "You can manage your consent through the private link in your confirmation e-mail.",
            "pt-BR": "Você pode gerenciar seu consentimento pelo link privado no e-mail de confirmação.",
            "es-419": "Puedes administrar tu consentimiento desde el enlace privado del correo de confirmación.",
        };
        const texts = noticeTextsSchema.parse(first.texts);
        texts[language] = sanitizeNoticeHtml(`${texts[language] ?? ""}<p>${additions[language]}</p>`);
        await db.$transaction(async (tx) => {
            await tx.privacyNoticeVersion.create({
                data: {
                    churchId: church.id,
                    number: 2,
                    texts,
                    summary: summaries[language],
                    publishedById: first.publishedById,
                    fromReadyText: first.fromReadyText,
                    retentionMonths: first.retentionMonths,
                },
            });
            await tx.privacyNoticeDraft.update({ where: { churchId: church.id }, data: { texts } });
        });
    }
    logger.info({ churchId: church.id }, "demo privacy");
}

/** Demo phones per country (E.164), so each Church's numbers read national. */
const DEMO_PHONES: Record<string, string[]> = {
    BR: ["+5511987650001", "+5511987650002", "+5511987650003"],
    KE: ["+254712650001", "+254712650002", "+254712650003"],
};

/**
 * Demo Persons without a login (once per Church): one with only a phone, a Guest with "where from", and one with a
 * church office and notes. Written as `registerPerson` leaves them: a Person and its Link.
 */
async function seedDemoPersons(church: { id: string; slug: string; country: string }) {
    if (await db.link.count({ where: { churchId: church.id, person: { userId: null } } })) return;
    const [phoneOnly, guest, office] = DEMO_PHONES[church.country] ?? DEMO_PHONES.BR!;
    const demo = [
        { person: { name: "Davi Ramos", phone: phoneOnly }, link: {} },
        {
            person: { name: "Grace Wanjiru", email: `grace.${church.slug}@example.com`, phone: guest, language: "en" },
            link: { guest: true, guestFrom: "Nairobi Central SDA Church" },
        },
        {
            person: { name: "Marta Oliveira", email: `marta.${church.slug}@example.com`, phone: office },
            link:
                church.country === "BR"
                    ? { churchOffice: "Diaconisa", notes: "Coordena a preparação da Santa Ceia." }
                    : { churchOffice: "Deaconess", notes: "Coordinates the Lord's Supper preparation." },
        },
    ];
    await db.$transaction(async (tx) => {
        for (const { person, link } of demo) {
            const { id } = await tx.person.create({ data: person, select: { id: true } });
            await tx.link.create({ data: { ...link, personId: id, churchId: church.id } });
        }
    });
    logger.info({ churchId: church.id, persons: demo.length }, "demo persons without a login");
}

/**
 * A demo inactive Person (once per Church): deactivated by an administrator 40 days ago, as `updatePerson` records it,
 * so "Inactive since" and the Inactive filter have someone to show.
 */
async function seedDemoInactive(church: { id: string; country: string }) {
    if (await db.link.count({ where: { churchId: church.id, active: false } })) return;
    const deactivatedAt = new Date();
    deactivatedAt.setUTCMonth(deactivatedAt.getUTCMonth() - 24);
    await db.$transaction(async (tx) => {
        const { id } = await tx.person.create({
            data: { name: "Rui Costa", phone: church.country === "KE" ? "+254712650004" : "+5511987650004" },
            select: { id: true },
        });
        await tx.link.create({
            data: {
                personId: id,
                churchId: church.id,
                active: false,
                deactivatedAt,
                retentionWarnedAt: new Date(),
                retentionWarningId: randomUUID(),
                retentionWarningQueuedAt: new Date(),
                deactivationCause: "administrator",
            },
        });
    });
    logger.info({ churchId: church.id }, "demo inactive person");
}

/**
 * Demo Invitations (once per Church), sent by its first administrator: Grace's pending, Marta's expired. No e-mail is
 * sent, so their links are unknown: resend one to try the flow.
 */
async function seedDemoInvitations(church: { id: string; slug: string }) {
    if (await db.invitation.count({ where: { churchId: church.id } })) return;
    const [inviter, grace, marta] = await Promise.all([
        db.link.findFirst({ where: { churchId: church.id, churchAdministrator: true, active: true }, select: { personId: true } }),
        db.person.findFirst({ where: { email: `grace.${church.slug}@example.com`, userId: null }, select: { id: true } }),
        db.person.findFirst({ where: { email: `marta.${church.slug}@example.com`, userId: null }, select: { id: true } }),
    ]);
    if (!grace || !marta) return;
    const day = 24 * 60 * 60 * 1000;
    const sent = (personId: string, daysAgo: number) => {
        const sentAt = new Date(Date.now() - daysAgo * day);
        return {
            personId,
            churchId: church.id,
            inviterId: inviter?.personId ?? null,
            tokenHash: hashInvitationToken(randomBytes(32).toString("base64url")),
            sentAt,
            expiresAt: new Date(sentAt.getTime() + INVITATION_DAYS * day),
        };
    };
    await db.invitation.createMany({ data: [sent(grace.id, 1), sent(marta.id, 10)], skipDuplicates: true });
    logger.info({ churchId: church.id }, "demo invitations");
}

/**
 * Demo Ministry leaders (once per Church): the first linked person leads two Ministries, the next ones one each, and
 * the last Ministry (alphabetically) has none.
 */
async function seedDemoLeaders(church: { id: string }) {
    if (await db.ministryLeader.count({ where: { ministry: { churchId: church.id } } })) return;
    const [ministries, links] = await Promise.all([
        db.ministry.findMany({ where: { churchId: church.id, ...notDeleted }, select: { id: true }, orderBy: { nameKey: "asc" } }),
        db.link.findMany({
            where: { churchId: church.id, active: true, churchAdministrator: false, person: { userId: { startsWith: "sample-user-" } } },
            select: { id: true },
            orderBy: { person: { userId: "asc" } },
        }),
    ]);
    if (ministries.length < 3 || links.length === 0) return;
    // Every Ministry but the last; the first two share the first person, then one person each (reused if few)
    const marks = ministries.slice(0, -1).map((ministry, index) => ({
        ministryId: ministry.id,
        linkId: links[Math.max(0, index - 1) % links.length]!.id,
    }));
    const { count } = await db.ministryLeader.createMany({ data: marks });
    logger.info({ churchId: church.id, leaders: count }, "demo ministry leaders");
}

/**
 * Demo serving marks (once per Church): every Link of the Church, logins and Persons without one alike, serves in two
 * Ministries of the first five (by name, so several people share each), except the last Link, left in "No Ministry".
 */
async function seedDemoServing(church: { id: string }) {
    if (await db.ministryPerson.count({ where: { ministry: { churchId: church.id } } })) return;
    const [ministries, links] = await Promise.all([
        db.ministry.findMany({ where: { churchId: church.id, ...notDeleted }, select: { id: true }, orderBy: { nameKey: "asc" }, take: 5 }),
        db.link.findMany({ where: { churchId: church.id }, select: { id: true }, orderBy: { createdAt: "asc" } }),
    ]);
    if (ministries.length < 2) return;
    const marks = links
        .slice(0, -1)
        .flatMap((link, index) =>
            [index, index + 1].map((offset) => ({ ministryId: ministries[offset % ministries.length]!.id, linkId: link.id })),
        );
    const { count } = await db.ministryPerson.createMany({ data: marks });
    logger.info({ churchId: church.id, serving: count }, "demo serving marks");
}

async function main() {
    await seedAdmin();
    await seedChurch();
    await seedSampleUsers();
    await seedDemoChurches();
}

main()
    .catch((error) => {
        logger.error({ err: error }, "seed failed");
        process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
