import type { ChurchContext } from "@/features/churches/service";
import { getOwnConsentPrompt } from "@/features/privacy/service";
import { listMyAssignments } from "@/features/schedules/service";
import { reconcileServiceHoursIfOutdated } from "@/features/services/service";
import { expireStartedSwaps, listHomePendingSwaps } from "@/features/swaps/service";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { notDeleted } from "@/lib/db";
import { type ChurchHome, HOME_ASSIGNMENTS_LIMIT, HOME_SWAPS_LIMIT } from "./schemas";

// Unified Church Home service: single source of truth shared by `/<church>` and `GET /api/v1/churches/{id}/home`.

export async function getChurchHome(context: ChurchContext): Promise<ChurchHome> {
    authorize(context, "church:view");

    // Deactivated Churches are strictly read-only and never carry a personal section
    if (!context.church.active || !context.link) {
        return {
            personal: null,
            nextService: null,
            churchAttention: null,
            ministryAttention: null,
        };
    }

    const linkId = context.link.id;
    // Active Church with an active Link: reconcile hours for the caller's Services and expire started Swaps once
    await reconcileServiceHoursIfOutdated(context.church.id, {
        pausedAt: null,
        schedules: {
            some: {
                ...notDeleted,
                status: "published",
                ministry: notDeleted,
                assignments: { some: { linkId, ...notDeleted } },
            },
        },
    });
    const now = new Date();
    await expireStartedSwaps(now, context.church.id);

    const [consentPrompt, myAssignments, swaps] = await Promise.all([
        // Own Consent prompt is strictly session-only; suppress for API keys
        context.actor.via === "session" ? getOwnConsentPrompt(context) : Promise.resolve(null),
        can(context, "church:schedules")
            ? listMyAssignments(context, { page: 1, pageSize: HOME_ASSIGNMENTS_LIMIT }, { now, skipSideEffects: true })
            : Promise.resolve({ data: [], pendingCount: 0, pagination: { page: 1, pageSize: HOME_ASSIGNMENTS_LIMIT, total: 0 } }),
        can(context, "church:swaps")
            ? listHomePendingSwaps(context, now, HOME_SWAPS_LIMIT)
            : Promise.resolve({
                  receivedSwaps: { items: [], total: 0, hasMore: false },
                  sentSwaps: { items: [], total: 0, hasMore: false },
              }),
    ]);

    return {
        personal: {
            consentPrompt,
            receivedSwaps: swaps.receivedSwaps,
            assignments: {
                items: myAssignments.data,
                total: myAssignments.pagination.total,
                pendingCount: myAssignments.pendingCount,
                hasMore: myAssignments.pagination.total > myAssignments.data.length,
            },
            sentSwaps: swaps.sentSwaps,
        },
        nextService: null,
        churchAttention: null,
        ministryAttention: null,
    };
}
