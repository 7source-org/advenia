/** UTC calendar months, clamped to the destination month's last day, as Postgres interval arithmetic does. */
export function retentionDeadline(deactivatedAt: Date, months: number): Date {
    const result = new Date(deactivatedAt);
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + months);
    const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
    result.setUTCDate(Math.min(deactivatedAt.getUTCDate(), lastDay));
    return result;
}

export const RETENTION_WARNING_MS = 30 * 86400000;

/** Only a recorded warning schedules removal; active Links and "never" have no date. */
export function removalDateOf(
    link: { active: boolean; deactivatedAt: Date | null; retentionWarnedAt: Date | null },
    months: number | null,
): Date | null {
    if (link.active || months === null || !link.deactivatedAt || !link.retentionWarnedAt) return null;
    return new Date(
        Math.max(retentionDeadline(link.deactivatedAt, months).getTime(), link.retentionWarnedAt.getTime() + RETENTION_WARNING_MS),
    );
}
