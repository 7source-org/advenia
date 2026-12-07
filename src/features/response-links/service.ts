// Response links (GLOSSARY.md): one Assignment of a Notification, confirmed or declined without a login. The signed
// token is the proof; opening the link changes nothing, only an explicit answer does, through the app's rules.
import type { Prisma } from "@prisma/client";
import { notificationLocale } from "@/features/notifications/send";
import { effectiveIdentity, lockChurch } from "@/features/persons/service";
import { isConfirmationOverdue } from "@/features/schedules/deadline";
import { answerAssignment, responseUnavailableError } from "@/features/schedules/responses";
import { type AssignmentResponse, communicatedPositionName } from "@/features/schedules/schemas";
import { lockServicePlanning } from "@/features/services/plan";
import { reconcileServiceHoursIfOutdated, serviceSelect, toService } from "@/features/services/service";
import { ApiError } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import type { ResponseLink, ResponseLinkAnswer } from "./schemas";
import { responseLinkIdOf } from "./token";

type Tx = Prisma.TransactionClient;

/** How long a Response link is kept after the Service it was sent for ended, before maintenance erases it. */
const KEPT_AFTER_SERVICE_MS = 30 * 24 * 60 * 60_000;

const linkNotFound = () => ApiError.notFound("This response link is not valid", "RESPONSE_LINK_NOT_FOUND");
const noLongerApplies = () =>
    ApiError.conflict("This Assignment no longer applies: there is nothing to answer", "RESPONSE_LINK_NO_LONGER_APPLIES");

function refuseApiKey(actor: Actor | null) {
    if (actor?.via === "apiKey")
        throw ApiError.forbidden("A response link is the person's own answer, never an API key's", "SESSION_REQUIRED");
}

const assignmentSelect = {
    id: true,
    status: true,
    positionId: true,
    linkId: true,
    deletedAt: true,
    declinedPositionName: true,
    link: { select: { personId: true, active: true } },
    schedule: {
        select: {
            id: true,
            serviceId: true,
            ministryId: true,
            status: true,
            deletedAt: true,
            publishedAt: true,
            publishedPositions: true,
            requiresPublicationVersion: true,
            confirmationDeadlineDate: true,
            updatedAt: true,
            ministry: { select: { name: true, deletedAt: true } },
            service: {
                select: {
                    ...serviceSelect,
                    churchId: true,
                    deletedAt: true,
                    church: { select: { name: true, defaultLanguage: true, active: true, deletedAt: true } },
                },
            },
        },
    },
} satisfies Prisma.AssignmentSelect;

/** The Response link a token proves, with its Assignment as it stands (null: erased). */
async function held(token: string, tx: Tx = db) {
    const id = responseLinkIdOf(token);
    const link = id
        ? await tx.responseLink.findUnique({
              where: { id },
              select: { personId: true, assignmentId: true, publishedAt: true, recipient: true },
          })
        : null;
    if (!link) throw linkNotFound();
    const assignment = await tx.assignment.findFirst({ where: { id: link.assignmentId, ...notDeleted }, select: assignmentSelect });
    return { link, assignment };
}
type Held = Awaited<ReturnType<typeof held>>;

/** The Assignment while the link still answers it: theirs, published, in a Service that stands and has not ended. */
function applying({ link, assignment }: Held, now: Date) {
    if (!assignment || assignment.deletedAt || !assignment.link?.active || assignment.link.personId !== link.personId) return null;
    const { schedule } = assignment;
    const { church } = schedule.service;
    if (schedule.deletedAt || schedule.status !== "published" || !schedule.publishedAt || schedule.ministry.deletedAt) return null;
    if (schedule.service.deletedAt || !church.active || church.deletedAt) return null;
    const service = toService(schedule.service);
    if (service.status === "cancelled" || (service.endsAt && service.endsAt.getTime() <= now.getTime())) return null;
    return { assignment, schedule, service, publishedAt: schedule.publishedAt };
}

async function viewOf(found: Held, now: Date): Promise<ResponseLink> {
    const identity = await effectiveIdentity(found.link.personId);
    const church = found.assignment?.schedule.service.church;
    const language = notificationLocale(identity?.language ?? null, church?.defaultLanguage ?? "");
    const current = applying(found, now);
    if (!current) return { state: "noLongerApplies", language, church: null, person: null, assignment: null };
    const { assignment, schedule, service, publishedAt } = current;
    const unavailable = responseUnavailableError(service, now);
    const status = assignment.status as "pending" | "confirmed" | "declined";
    return {
        state: "open",
        language,
        church: { name: church!.name },
        person: identity ? { name: identity.name } : null,
        assignment: {
            id: assignment.id,
            service: service.name,
            ministry: schedule.ministry.name,
            position:
                status === "declined" && assignment.declinedPositionName
                    ? assignment.declinedPositionName
                    : communicatedPositionName(schedule.publishedPositions, assignment.positionId),
            localDate: service.localDate,
            startTime: service.startTime,
            endTime: service.endTime,
            startsAt: service.startsAt,
            endsAt: service.endsAt,
            timeZone: service.timeZone,
            status,
            publishedAt,
            confirmationDeadline: schedule.confirmationDeadlineDate,
            overdue: status === "pending" && isConfirmationOverdue(schedule.confirmationDeadlineDate, service.timeZone, now),
            outdated: publishedAt.getTime() !== found.link.publishedAt.getTime(),
            canConfirm: !unavailable && status === "pending",
            canDecline: !unavailable && status !== "declined",
            unavailable: unavailable?.code ?? null,
        },
    };
}

/** The Service's hours brought up to date with the time zone rules, as the app does before showing them. */
async function reconcile({ assignment }: Held) {
    if (assignment) await reconcileServiceHoursIfOutdated(assignment.schedule.service.churchId, { id: assignment.schedule.serviceId });
}

/** Public, the signed token is the proof: the Assignment as it stands, in its Person's language. Changes nothing. */
export async function getResponseLink(actor: Actor | null, token: string): Promise<ResponseLink> {
    refuseApiKey(actor);
    const found = await held(token);
    await reconcile(found);
    return viewOf(await held(token), new Date());
}

async function answer(actor: Actor | null, token: string, input: ResponseLinkAnswer, response: AssignmentResponse) {
    refuseApiKey(actor);
    const found = await held(token);
    await reconcile(found);
    const churchId = found.assignment?.schedule.service.churchId;
    if (!churchId) throw noLongerApplies();
    const now = new Date();
    await db.$transaction(async (tx) => {
        await lockServicePlanning(tx, churchId);
        await lockChurch(tx, churchId);
        const locked = await held(token, tx);
        const current = applying(locked, now);
        if (!current) throw noLongerApplies();
        const { assignment, schedule, service } = current;
        await answerAssignment(
            tx,
            {
                churchId,
                service,
                schedule,
                assignment: {
                    id: assignment.id,
                    status: assignment.status,
                    positionId: assignment.positionId,
                    personId: locked.link.personId,
                    linkId: assignment.linkId!,
                },
            },
            // Without a publication named, the answer is for the one the link was sent for
            { response, publishedAt: input.publishedAt ?? locked.link.publishedAt.toISOString() },
            // A Guardian's copy answers for the minor: recorded as the Guardian's answer
            { userId: null, via: "responseLink", answeredBy: locked.link.recipient === "guardian" ? "guardian" : "person" },
            now,
        );
    });
    return viewOf(await held(token), now);
}

/** Public, the signed token is the proof: confirms the Assignment (as in the app), then shows it. */
export async function confirmResponseLink(actor: Actor | null, token: string, input: ResponseLinkAnswer): Promise<ResponseLink> {
    return answer(actor, token, input, "confirm");
}

/** Public, the signed token is the proof: declines the Assignment (as in the app), then shows it. */
export async function declineResponseLink(actor: Actor | null, token: string, input: ResponseLinkAnswer): Promise<ResponseLink> {
    return answer(actor, token, input, "decline");
}

/**
 * Maintenance: erases the Response links of Services that ended long ago. A link whose Service was rescheduled later
 * than when it was sent moves its expiry to the Service's end instead, so an older e-mail keeps working until then.
 * Returns how many were erased.
 */
export async function expireResponseLinks(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - KEPT_AFTER_SERVICE_MS);
    const candidates = await db.responseLink.findMany({ where: { expiresAt: { lt: cutoff } }, select: { id: true, assignmentId: true } });
    if (!candidates.length) return 0;
    const standing = await db.assignment.findMany({
        where: {
            id: { in: [...new Set(candidates.map(({ assignmentId }) => assignmentId))] },
            ...notDeleted,
            // A Service under review (no end yet) keeps its links until its hours are known
            schedule: { ...notDeleted, service: { ...notDeleted, cancelledAt: null, OR: [{ endsAt: { gte: cutoff } }, { endsAt: null }] } },
        },
        select: { id: true, schedule: { select: { service: { select: { endsAt: true } } } } },
    });
    const endsAt = new Map(standing.map(({ id, schedule }) => [id, schedule.service.endsAt]));
    const [kept, erased] = [
        candidates.filter(({ assignmentId }) => endsAt.has(assignmentId)),
        candidates.filter(({ assignmentId }) => !endsAt.has(assignmentId)),
    ];
    // Each Service has its own end: one statement per rescheduled Service still ahead, rare and few
    for (const [assignmentId, expiresAt] of endsAt) {
        if (!expiresAt) continue;
        const ids = kept.filter((link) => link.assignmentId === assignmentId).map(({ id }) => id);
        // eslint-disable-next-line advenia/no-query-in-loop -- one statement per rescheduled Service's end, rare and few
        await db.responseLink.updateMany({ where: { id: { in: ids } }, data: { expiresAt } });
    }
    const { count } = await db.responseLink.deleteMany({ where: { id: { in: erased.map(({ id }) => id) } } });
    return count;
}
