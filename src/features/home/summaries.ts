import { ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import type { ServiceSummaryRow } from "@/features/services/service";
import type { HomeMinistryHeader } from "./schemas";

export const SERVICE_CHRONOLOGICAL_ORDER = [{ localDate: "asc" }, { startTime: "asc" }, { name: "asc" }, { id: "asc" }] as const;

export function toHomeMinistryHeader({
    id,
    name,
    icon,
    color,
}: {
    id: string;
    name: string;
    icon: string;
    color: string;
}): HomeMinistryHeader {
    return { id, name, icon: ministryIconSchema.parse(icon), color: ministryColorSchema.parse(color) };
}

/** A resolved end must be ahead of now. A pending interval remains live until its review cutoff or known start. */
export function upcomingOrInProgressServiceWhere(now: Date) {
    return {
        OR: [
            { startsAt: { not: null }, endsAt: { gt: now } },
            { startsAt: null, startReviewUntil: { gt: now } },
            { endsAt: null, OR: [{ startReviewUntil: { gt: now } }, { startsAt: { gt: now } }] },
        ],
    };
}

export function isUpcomingOrInProgressService({ startsAt, endsAt, startReviewUntil }: ServiceSummaryRow, now: Date) {
    if (startsAt && endsAt) return endsAt > now;
    return (startReviewUntil !== null && startReviewUntil > now) || (endsAt === null && startsAt !== null && startsAt > now);
}
