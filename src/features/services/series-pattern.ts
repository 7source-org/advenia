import type { Temporal } from "@js-temporal/polyfill";

export const weekOf = (date: Temporal.PlainDate) => date.subtract({ days: date.dayOfWeek - 1 });
const dayOf = (week: Temporal.PlainDate, weekday: number) => week.add({ days: weekday - 1 }).toString();

export function isDatePaused(pauses: readonly { startDate: string; endDate: string | null }[], localDate: string): boolean {
    return pauses.some(({ startDate, endDate }) => localDate >= startDate && (endDate === null || localDate < endDate));
}

export function occurrencePattern<Pattern extends { weekday: number }>(
    series: Pattern & { effectiveStartDate: string; revisions: readonly (Pattern & { effectiveDate: string })[] },
    week: Temporal.PlainDate,
): (Pattern & { localDate: string }) | null {
    let pattern: Pattern = series;
    let localDate = dayOf(week, pattern.weekday);
    let active = localDate >= series.effectiveStartDate;
    for (const revision of series.revisions) {
        if (active && localDate < revision.effectiveDate) break;
        const revisedDate = dayOf(week, revision.weekday);
        // Both weekdays must be in effect before moving the occurrence in this week.
        if (revisedDate < revision.effectiveDate) continue;
        pattern = revision;
        localDate = revisedDate;
        active = localDate >= series.effectiveStartDate;
    }
    return active ? { ...pattern, localDate } : null;
}
