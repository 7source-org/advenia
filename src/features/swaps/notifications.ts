// Swap and Handover Notifications (ADR 0008): immediate, essential Notifications written inside the same database
// transaction as the state change, with Guardian copies (including guardian-only swapAccepted when a minor accepts)
// and zero leakage of the optional `reason`.
import type { Prisma } from "@prisma/client";
import type { NotifiedAssignment, StoredNotifiedSwap, SwapNotificationKind } from "@/features/notifications/schemas";
import {
    type BatchNotificationEntry,
    notificationLocale,
    writeGuardianOnlyNotification,
    writeNotification,
    writeNotificationsBatch,
} from "@/features/notifications/send";
import { effectiveIdentities } from "@/features/persons/service";
import { isAwaitingConsent, declineRecipientsOf } from "@/features/schedules/drafts";
import { communicatedPositionName } from "@/features/schedules/schemas";
import type { SwapKind, SwapVoidReason } from "./schemas";

type Tx = Prisma.TransactionClient;

export type SwapNotificationChurch = {
    id: string;
    name: string;
    slug: string;
    defaultLanguage: string;
    requireConsent: boolean;
};

const notificationAssignmentSelect = {
    id: true,
    positionId: true,
    declinedPositionName: true,
    schedule: {
        select: {
            publishedPositions: true,
            ministry: { select: { name: true } },
            service: {
                select: {
                    name: true,
                    localDate: true,
                    startsAt: true,
                    endsAt: true,
                    startReviewUntil: true,
                    timeZone: true,
                },
            },
        },
    },
} satisfies Prisma.AssignmentSelect;

const notificationPartyLinkSelect = {
    id: true,
    personId: true,
    active: true,
    consentState: true,
    guardianName: true,
    guardianEmail: true,
    person: { select: { userId: true } },
} satisfies Prisma.LinkSelect;

export const swapNotificationRowSelect = {
    id: true,
    kind: true,
    ministryId: true,
    ministry: { select: { name: true } },
    requesterLink: { select: notificationPartyLinkSelect },
    recipientLink: { select: notificationPartyLinkSelect },
    requesterAssignment: { select: notificationAssignmentSelect },
    targetAssignment: { select: notificationAssignmentSelect },
} satisfies Prisma.SwapRequestSelect;

export type SwapNotificationRow = Prisma.SwapRequestGetPayload<{ select: typeof swapNotificationRowSelect }>;
type NotificationAssignmentRow = Prisma.AssignmentGetPayload<{ select: typeof notificationAssignmentSelect }>;
type PartyLink = Prisma.LinkGetPayload<{ select: typeof notificationPartyLinkSelect }>;

/** Resolves the communicated Position name of an Assignment (preferring the published snapshot, falling back to declinedPositionName). */
export function resolvedPositionName(row: {
    positionId: string;
    declinedPositionName: string | null;
    schedule: { publishedPositions: Prisma.JsonValue };
}): string | null {
    return row.schedule.publishedPositions !== null
        ? communicatedPositionName(row.schedule.publishedPositions, row.positionId)
        : row.declinedPositionName;
}

function toNotifiedAssignment(row: NotificationAssignmentRow): NotifiedAssignment {
    const { schedule } = row;
    const { service } = schedule;
    const position = resolvedPositionName(row);
    return {
        assignmentId: row.id,
        service: service.name,
        ministry: schedule.ministry.name,
        position,
        startsAt: service.startsAt ? service.startsAt.toISOString() : null,
        endsAt: service.endsAt ? service.endsAt.toISOString() : null,
        ...(service.startsAt === null || service.endsAt === null ? { localDate: service.localDate } : {}),
        timeZone: service.timeZone,
        change: "added",
    };
}

function assignmentsOf(row: SwapNotificationRow): NotifiedAssignment[] {
    return [toNotifiedAssignment(row.requesterAssignment), ...(row.targetAssignment ? [toNotifiedAssignment(row.targetAssignment)] : [])];
}

function isEligibleParty(link: PartyLink | null, requireConsent: boolean): link is PartyLink {
    return link !== null && link.active && link.person.userId !== null && !isAwaitingConsent(requireConsent, link.consentState);
}

function swapPayload(
    row: { id: string; kind: SwapKind; ministry: { name: string } },
    extra: Omit<StoredNotifiedSwap, "requestId" | "kind" | "ministry">,
): StoredNotifiedSwap {
    return {
        requestId: row.id,
        kind: row.kind,
        ministry: row.ministry.name,
        ...extra,
    };
}

async function sendToParty(
    tx: Tx,
    church: SwapNotificationChurch,
    row: SwapNotificationRow,
    target: PartyLink,
    counterpart: PartyLink | null,
    kind: SwapNotificationKind,
    extra: { voidReason?: SwapVoidReason } = {},
): Promise<string | null> {
    const personIds = [target.personId, ...(counterpart ? [counterpart.personId] : [])];
    const identities = await effectiveIdentities(personIds, tx);
    const identity = identities.get(target.personId);
    if (!identity) return null;
    const counterpartIdentity = counterpart ? (identities.get(counterpart.personId) ?? null) : null;
    const { id } = await writeNotification(tx, {
        churchId: church.id,
        identity,
        guardian: target,
        kind,
        locale: notificationLocale(identity.language, church.defaultLanguage),
        content: {
            church: { name: church.name, slug: church.slug },
            assignments: assignmentsOf(row),
            swap: swapPayload(row, {
                counterpart: counterpartIdentity?.name ?? null,
                counterpartPersonId: counterpartIdentity?.personId ?? null,
                ...(extra.voidReason && { voidReason: extra.voidReason }),
            }),
        },
        ministryIds: [row.ministryId],
    });
    return id;
}

/** Immediate `swapRequested` Notification to the recipient (and their Guardian if a minor). */
export async function notifySwapRequested(tx: Tx, church: SwapNotificationChurch, row: SwapNotificationRow): Promise<void> {
    if (!isEligibleParty(row.recipientLink, church.requireConsent)) return;
    await sendToParty(tx, church, row, row.recipientLink, row.requesterLink, "swapRequested");
}

/**
 * Immediate Notifications on acceptance:
 * - `swapAccepted` to the requester (and their Guardian if a minor);
 * - when the accepter (recipient) is a minor with a Guardian e-mail, a guardian-only `swapAccepted` (`userId: null`,
 *   only a `guardian` e-mail delivery — no duplicate e-mail or in-app Notification for the minor);
 * - `swapCompleted` to active Ministry leaders (falling back to active Church administrators when the Ministry has
 *   none), excluding both requester and recipient.
 *
 * Returns the requester's `swapAccepted` Notification id (used by `CommunicatedAssignment` for Swap handoff).
 */
export async function notifySwapAccepted(
    tx: Tx,
    church: SwapNotificationChurch,
    row: SwapNotificationRow,
): Promise<{ requesterNotificationId: string | null }> {
    const partyIds = [
        ...(row.requesterLink ? [row.requesterLink.personId] : []),
        ...(row.recipientLink ? [row.recipientLink.personId] : []),
    ];
    const { recipientPersonIds } = await declineRecipientsOf(tx, church.id, row.ministryId);
    const partySet = new Set(partyIds);
    const leaderPersonIds = recipientPersonIds.filter((personId) => !partySet.has(personId));

    const [identities, leaderLinks] = await Promise.all([
        effectiveIdentities([...partyIds, ...leaderPersonIds], tx),
        leaderPersonIds.length
            ? tx.link.findMany({
                  where: { churchId: church.id, personId: { in: leaderPersonIds }, active: true },
                  select: { personId: true, guardianName: true, guardianEmail: true },
              })
            : Promise.resolve([]),
    ]);
    const leaderLinkOf = new Map(leaderLinks.map((link) => [link.personId, link]));

    const requesterIdentity = row.requesterLink ? (identities.get(row.requesterLink.personId) ?? null) : null;
    const recipientIdentity = row.recipientLink ? (identities.get(row.recipientLink.personId) ?? null) : null;
    const assignments = assignmentsOf(row);

    let requesterNotificationId: string | null = null;
    if (row.requesterLink && requesterIdentity && isEligibleParty(row.requesterLink, church.requireConsent)) {
        const { id } = await writeNotification(tx, {
            churchId: church.id,
            identity: requesterIdentity,
            guardian: row.requesterLink,
            kind: "swapAccepted",
            locale: notificationLocale(requesterIdentity.language, church.defaultLanguage),
            content: {
                church: { name: church.name, slug: church.slug },
                assignments,
                swap: swapPayload(row, {
                    counterpart: recipientIdentity?.name ?? null,
                    counterpartPersonId: recipientIdentity?.personId ?? null,
                }),
            },
            ministryIds: [row.ministryId],
        });
        requesterNotificationId = id;
    }

    // Minor accepting as recipient: Guardian-only swapAccepted (userId: null, guardian email delivery only)
    if (row.recipientLink && recipientIdentity && row.recipientLink.guardianName && row.recipientLink.guardianEmail) {
        await writeGuardianOnlyNotification(tx, {
            churchId: church.id,
            personId: recipientIdentity.personId,
            guardian: row.recipientLink,
            kind: "swapAccepted",
            locale: notificationLocale(recipientIdentity.language, church.defaultLanguage),
            content: {
                church: { name: church.name, slug: church.slug },
                assignments,
                swap: swapPayload(row, {
                    counterpart: requesterIdentity?.name ?? null,
                    counterpartPersonId: requesterIdentity?.personId ?? null,
                    acceptedByMinor: true,
                }),
            },
            ministryIds: [row.ministryId],
        });
    }

    // Leaders / fallback Church administrators (excluding requester and recipient), written in a single batch
    const leaderEntries: BatchNotificationEntry[] = [];
    for (const leaderPersonId of leaderPersonIds) {
        const leaderIdentity = identities.get(leaderPersonId);
        if (!leaderIdentity) continue;
        leaderEntries.push({
            churchId: church.id,
            identity: leaderIdentity,
            guardian: leaderLinkOf.get(leaderPersonId) ?? null,
            kind: "swapCompleted",
            locale: notificationLocale(leaderIdentity.language, church.defaultLanguage),
            content: {
                church: { name: church.name, slug: church.slug },
                assignments,
                swap: swapPayload(row, {
                    requester: requesterIdentity?.name ?? null,
                    requesterPersonId: requesterIdentity?.personId ?? null,
                    recipient: recipientIdentity?.name ?? null,
                    recipientPersonId: recipientIdentity?.personId ?? null,
                }),
            },
            ministryIds: [row.ministryId],
        });
    }
    await writeNotificationsBatch(tx, leaderEntries);

    return { requesterNotificationId };
}

/** Immediate `swapRefused` Notification to the requester (and their Guardian if a minor). */
export async function notifySwapRefused(tx: Tx, church: SwapNotificationChurch, row: SwapNotificationRow): Promise<void> {
    if (!isEligibleParty(row.requesterLink, church.requireConsent)) return;
    await sendToParty(tx, church, row, row.requesterLink, row.recipientLink, "swapRefused");
}

/** Immediate `swapWithdrawn` Notification to the recipient ONLY (never the requester who withdrew). */
export async function notifySwapWithdrawn(tx: Tx, church: SwapNotificationChurch, row: SwapNotificationRow): Promise<void> {
    if (!isEligibleParty(row.recipientLink, church.requireConsent)) return;
    await sendToParty(tx, church, row, row.recipientLink, row.requesterLink, "swapWithdrawn");
}

/**
 * Immediate `swapVoided` Notifications to eligible non-causing parties of voided Swap/Handover requests.
 * `serviceStarted` never sends a Notification; parties who caused the void (`causingLinkId`), or whose Link is
 * removed, inactive, login-less or awaiting Consent, are excluded.
 */
export async function notifyVoidedSwaps(
    tx: Tx,
    church: SwapNotificationChurch,
    rows: readonly SwapNotificationRow[],
    {
        voidReason,
        excludedLinkIds,
        anonymisedLinkIds,
    }: {
        voidReason: SwapVoidReason;
        excludedLinkIds?: ReadonlySet<string>;
        anonymisedLinkIds?: ReadonlySet<string>;
    },
): Promise<void> {
    if (!rows.length || voidReason === "serviceStarted") return;
    const personIds = [
        ...new Set(
            rows.flatMap((row) => [
                ...(row.requesterLink ? [row.requesterLink.personId] : []),
                ...(row.recipientLink ? [row.recipientLink.personId] : []),
            ]),
        ),
    ];
    const identities = await effectiveIdentities(personIds, tx);

    const entries: BatchNotificationEntry[] = [];
    for (const row of rows) {
        const assignments = assignmentsOf(row);
        const parties: [PartyLink | null, PartyLink | null][] = [
            [row.requesterLink, row.recipientLink],
            [row.recipientLink, row.requesterLink],
        ];
        for (const [party, counterpart] of parties) {
            if (!isEligibleParty(party, church.requireConsent)) continue;
            if (excludedLinkIds?.has(party.id)) continue;
            const identity = identities.get(party.personId);
            if (!identity) continue;
            const counterpartAnonymised = counterpart !== null && anonymisedLinkIds?.has(counterpart.id);
            const counterpartIdentity = counterpart && !counterpartAnonymised ? (identities.get(counterpart.personId) ?? null) : null;
            entries.push({
                churchId: church.id,
                identity,
                guardian: party,
                kind: "swapVoided",
                locale: notificationLocale(identity.language, church.defaultLanguage),
                content: {
                    church: { name: church.name, slug: church.slug },
                    assignments,
                    swap: swapPayload(row, {
                        counterpart: counterpartIdentity?.name ?? null,
                        counterpartPersonId: counterpartIdentity?.personId ?? null,
                        voidReason,
                    }),
                },
                ministryIds: [row.ministryId],
            });
        }
    }
    await writeNotificationsBatch(tx, entries);
}
