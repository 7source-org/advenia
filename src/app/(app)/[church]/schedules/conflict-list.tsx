"use client";

import { TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { describeUnavailability } from "@/components/unavailability/describe-unavailability";
import type { Conflict } from "@/features/schedules/schemas";
import type { Unavailability } from "@/features/unavailability/schemas";

/** The Unavailabilities behind the Conflicts the reader may read, by id (the rest show their kind alone). */
export type ConflictDetails = Record<string, Unavailability>;

/**
 * The Conflicts of an Assignment or a candidate, one line each: a warning that never blocks. The period and reason come
 * from the Unavailability when the reader may read it.
 */
export function ConflictList({ conflicts, details }: { conflicts: readonly Conflict[]; details: ConflictDetails }) {
    const t = useTranslations("Schedules.conflicts");
    const unavailability = useTranslations("Unavailability");
    const format = useFormatter();
    if (!conflicts.length) return null;
    return (
        <ul className="space-y-1 text-sm">
            {conflicts.map((conflict) => {
                const detail = details[conflict.unavailabilityId];
                return (
                    <li key={conflict.unavailabilityId} className="flex items-start gap-1.5">
                        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                        <span>
                            {detail
                                ? t("unavailableDuring", { period: describeUnavailability(format, unavailability, detail) })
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
