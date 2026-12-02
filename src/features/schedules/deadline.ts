import { Temporal } from "@js-temporal/polyfill";

/**
 * Computes the announced local confirmation deadline date (`YYYY-MM-DD`) by subtracting calendar days
 * from the Service's local start date. Independent of the Service's start hour or overnight end.
 */
export function confirmationDeadlineDateOf(serviceLocalDate: string, daysBefore: number): string {
    return Temporal.PlainDate.from(serviceLocalDate).subtract({ days: daysBefore }).toString();
}

/**
 * The exact UTC instant at which a Pending Assignment becomes overdue: midnight at the end of the
 * announced local deadline date (start of the next local calendar day) in the Service's stored time zone.
 */
export function confirmationDeadlineCutoff(deadlineDate: string, timeZone: string): Date {
    const nextDay = Temporal.PlainDate.from(deadlineDate).add({ days: 1 });
    return new Date(nextDay.toZonedDateTime(timeZone).epochMilliseconds);
}

/** Whether a Pending Assignment with the given announced deadline is overdue at `now`. */
export function isConfirmationOverdue(deadlineDate: string | null, timeZone: string, now = new Date()): boolean {
    if (!deadlineDate) return false;
    return now.getTime() >= confirmationDeadlineCutoff(deadlineDate, timeZone).getTime();
}
