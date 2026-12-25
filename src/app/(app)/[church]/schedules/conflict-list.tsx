"use client";

import { TriangleAlertIcon } from "lucide-react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { describeUnavailability } from "@/components/unavailability/describe-unavailability";
import type { Conflict, ScheduleConflict } from "@/features/schedules/schemas";
import type { Unavailability } from "@/features/unavailability/schemas";
import type { OwnConflict } from "./own-conflict";

/** The Unavailabilities behind the Conflicts the reader may read, by id (the rest show their kind alone). */
export type ConflictDetails = Record<string, Unavailability>;

/** One badge per kind of Conflict an Assignment or a candidate has: "Unavailable", "Serving elsewhere". */
export function ConflictBadges({ conflicts }: { conflicts: readonly Conflict[] | undefined }) {
    const t = useTranslations("Schedules");
    return (
        <>
            {conflicts?.some(({ kind }) => kind === "unavailable") && <Badge variant="destructive">{t("unavailableBadge")}</Badge>}
            {conflicts?.some(({ kind }) => kind === "assigned") && <Badge variant="destructive">{t("assignedBadge")}</Badge>}
        </>
    );
}

/**
 * The Conflicts of an Assignment or a candidate, one line each: a warning that never blocks. The period and reason come
 * from the Unavailability when the reader may read it; another Assignment is named by its Ministry and Service only.
 */
export function ConflictList({ conflicts, details }: { conflicts: readonly Conflict[]; details: ConflictDetails }) {
    const t = useTranslations("Schedules.conflicts");
    const unavailability = useTranslations("Unavailability");
    const format = useFormatter();
    const now = useNow();
    if (!conflicts.length) return null;
    return (
        <ul className="space-y-1 text-sm">
            {conflicts.map((conflict) => {
                if (conflict.kind === "assigned") {
                    return (
                        <li key={conflict.assignmentId} className="flex items-start gap-1.5">
                            <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                            <span>{t("assigned", { ministry: conflict.ministryName, service: conflict.serviceName })}</span>
                        </li>
                    );
                }
                const detail = details[conflict.unavailabilityId];
                return (
                    <li key={conflict.unavailabilityId} className="flex items-start gap-1.5">
                        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                        <span>
                            {detail
                                ? t("unavailableDuring", { period: describeUnavailability(format, unavailability, detail, now) })
                                : t("unavailable")}
                            {detail?.reason && (
                                <span className="text-muted-foreground"> · {unavailability("reasonLine", { reason: detail.reason })}</span>
                            )}
                        </span>
                    </li>
                );
            })}
        </ul>
    );
}

/** The Assignments in Conflict of one Schedule, as the publish previews list them: who, where, and each Conflict. */
export function ScheduleConflictList({ items, details }: { items: readonly ScheduleConflict[]; details: ConflictDetails }) {
    const t = useTranslations("Schedules");
    if (!items.length) return null;
    return (
        <ul className="space-y-2">
            {items.map(({ assignmentId, positionName, person, conflicts }) => (
                <li key={assignmentId} className="space-y-1">
                    <p className="text-sm font-medium">
                        {person?.name ?? t("nameUnavailable")}
                        {" · "}
                        {positionName ?? t("implicitPosition")}
                    </p>
                    <ConflictList conflicts={conflicts} details={details} />
                </li>
            ))}
        </ul>
    );
}

/** The person's own Conflicts on an Assignment of theirs (the Home): "you are unavailable then", "you are also serving…". */
export function MyConflictList({ conflicts }: { conflicts: readonly OwnConflict[] }) {
    const t = useTranslations("Schedules.conflicts");
    if (!conflicts.length) return null;
    return (
        <ul className="space-y-1 text-sm">
            {conflicts.map((conflict) => (
                <li
                    key={conflict.kind === "assigned" ? conflict.assignmentId : conflict.unavailabilityId}
                    className="flex items-start gap-1.5">
                    <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <span>
                        {conflict.kind === "assigned"
                            ? t("mineAssigned", { ministry: conflict.ministryName, service: conflict.serviceName })
                            : t("mineUnavailable")}
                    </span>
                </li>
            ))}
        </ul>
    );
}
