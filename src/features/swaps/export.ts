// Batched read of a Person's Swap and Handover history across Churches for privacy views and exports.
import type { Prisma } from "@prisma/client";
import { effectiveIdentities } from "@/features/persons/service";
import type { PersonSwapAssignmentExport, PersonSwapExport } from "@/features/privacy/schemas";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { type ChurchRole, can, churchRolesOf, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { resolvedPositionName } from "./notifications";

export type PrivacySwapViewer = { kind: "churchContext"; churchRoles: readonly ChurchRole[] } | { kind: "self" } | { kind: "token" };

const exportAssignmentSelect = {
    id: true,
    scheduleId: true,
    positionId: true,
    declinedPositionName: true,
    schedule: {
        select: {
            publishedPositions: true,
            service: {
                select: {
                    id: true,
                    name: true,
                    localDate: true,
                    startTime: true,
                    endTime: true,
                    endsNextDay: true,
                    timeZone: true,
                    cancelledAt: true,
                },
            },
        },
    },
} satisfies Prisma.AssignmentSelect;

const exportSwapSelect = {
    id: true,
    churchId: true,
    ministryId: true,
    kind: true,
    status: true,
    voidReason: true,
    requesterLinkId: true,
    recipientLinkId: true,
    reason: true,
    createdAt: true,
    resolvedAt: true,
    ministry: { select: { id: true, name: true } },
    requesterLink: { select: { id: true, personId: true, consentState: true } },
    recipientLink: { select: { id: true, personId: true, consentState: true } },
    requesterAssignment: { select: exportAssignmentSelect },
    targetAssignment: { select: exportAssignmentSelect },
} satisfies Prisma.SwapRequestSelect;

type ExportAssignmentRow = Prisma.AssignmentGetPayload<{ select: typeof exportAssignmentSelect }>;

function toExportAssignment(row: ExportAssignmentRow): PersonSwapAssignmentExport {
    const { service } = row.schedule;
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        service: {
            id: service.id,
            name: service.name,
            localDate: service.localDate,
            startTime: service.startTime,
            endTime: service.endTime,
            endsNextDay: service.endsNextDay,
            timeZone: service.timeZone,
            status: service.cancelledAt ? "cancelled" : "scheduled",
        },
        position: {
            id: row.positionId,
            name: resolvedPositionName(row),
        },
    };
}

/**
 * Batched lookup of every Pending and historical Swap and Handover in `churchIds` where `personId` was requester or
 * recipient, for `ChurchDataBlock.swaps`. Preserves history even if the underlying Ministry, Schedule or Service was
 * deleted or cancelled, never exposes counterpart contacts, and masks awaiting-Consent counterparts according to
 * `ministry:read-swaps-reasons` for the viewer (`churchContext` uses the caller's Church roles, `self` resolves the
 * person's own active standing per Church/Ministry, and `token` has no staff roles).
 */
export async function personSwapsAcrossChurches(
    churchIds: readonly string[],
    personId: string,
    viewer: PrivacySwapViewer,
): Promise<Map<string, PersonSwapExport[]>> {
    const result = new Map<string, PersonSwapExport[]>(churchIds.map((churchId) => [churchId, []]));
    if (!churchIds.length) return result;

    const links = await db.link.findMany({
        where: { personId, churchId: { in: [...churchIds] } },
        select: {
            id: true,
            churchId: true,
            active: true,
            churchAdministrator: true,
            church: { select: { requireConsent: true } },
            ministryLeaders: {
                where: { ...notDeleted, ministry: notDeleted },
                select: { ministryId: true },
            },
        },
    });
    if (!links.length) return result;

    const linkByChurch = new Map(links.map((link) => [link.churchId, link]));
    const linkIds = links.map(({ id }) => id);
    const ledMinistriesByChurch = new Map(
        links.map((link) => [link.churchId, new Set(link.active ? link.ministryLeaders.map(({ ministryId }) => ministryId) : [])]),
    );
    const selfChurchRolesByChurch = new Map(
        links.map((link) => {
            const ledIds = ledMinistriesByChurch.get(link.churchId)!;
            const standing = link.active ? { churchAdministrator: link.churchAdministrator, ministryLeader: ledIds.size > 0 } : null;
            return [link.churchId, churchRolesOf(standing, { role: "user" })];
        }),
    );

    // adr-0004: allow-deleted — historical Swaps and Handovers remain readable in privacy exports even after their
    // Ministry, Schedule, Assignment or Service is logically deleted or cancelled.
    const rows = await db.swapRequest.findMany({
        where: {
            churchId: { in: [...churchIds] },
            OR: [{ requesterLinkId: { in: linkIds } }, { recipientLinkId: { in: linkIds } }],
        },
        select: exportSwapSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (!rows.length) return result;

    const canSeeAwaitingName = (churchId: string, ministryId: string): boolean => {
        if (viewer.kind === "token") return false;
        if (viewer.kind === "churchContext") {
            return can({ ministryRoles: ministryRolesOf(viewer.churchRoles, false) }, "ministry:read-swaps-reasons");
        }
        const churchRoles = selfChurchRolesByChurch.get(churchId) ?? [];
        const leads = ledMinistriesByChurch.get(churchId)?.has(ministryId) ?? false;
        return can({ ministryRoles: ministryRolesOf(churchRoles, leads) }, "ministry:read-swaps-reasons");
    };

    const visibleCounterpartIds = new Set<string>();
    const prepared = rows.flatMap((row) => {
        const ownLink = linkByChurch.get(row.churchId);
        if (!ownLink) return [];
        const role = row.requesterLinkId === ownLink.id ? ("requester" as const) : ("recipient" as const);
        const otherLink = role === "requester" ? row.recipientLink : row.requesterLink;
        const awaitingConsent = otherLink !== null && isAwaitingConsent(ownLink.church.requireConsent, otherLink.consentState);
        const canSeeCounterpart = otherLink !== null && (!awaitingConsent || canSeeAwaitingName(row.churchId, row.ministryId));
        if (canSeeCounterpart) visibleCounterpartIds.add(otherLink.personId);
        return [{ row, role, otherLink, awaitingConsent, canSeeCounterpart }];
    });

    const identities = visibleCounterpartIds.size ? await effectiveIdentities([...visibleCounterpartIds]) : new Map();

    for (const { row, role, otherLink, awaitingConsent, canSeeCounterpart } of prepared) {
        result.get(row.churchId)?.push({
            id: row.id,
            kind: row.kind,
            role,
            status: row.status,
            voidReason: row.voidReason,
            ministry: { id: row.ministry.id, name: row.ministry.name },
            requesterAssignment: toExportAssignment(row.requesterAssignment),
            targetAssignment: row.targetAssignment ? toExportAssignment(row.targetAssignment) : null,
            counterpart: canSeeCounterpart && otherLink ? (identities.get(otherLink.personId)?.name ?? null) : null,
            counterpartAwaitingConsent: awaitingConsent,
            reason: row.reason,
            createdAt: row.createdAt,
            resolvedAt: row.resolvedAt,
        });
    }

    return result;
}
