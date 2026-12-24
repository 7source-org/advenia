const MINUTE = 60_000;

/** Minutes ahead of UTC in the zone, at that instant. */
function offsetAt(instant: number, timeZone: string) {
    const { year, month, day, hour, minute } = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
            timeZone,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
        })
            .formatToParts(instant)
            .map(({ type, value }) => [type, Number(value)]),
    );
    return (Date.UTC(year!, month! - 1, day, hour, minute) - instant) / MINUTE;
}

/**
 * Whether the clocks go back in the zone on that date: some hours then happen twice. For the browser, which has no Temporal;
 * the service resolves the hours themselves (`local-time.ts`, ADR 0007).
 */
export function clocksGoBackOn(localDate: string, timeZone: string) {
    const utcMidnight = Date.parse(`${localDate}T00:00:00Z`);
    if (Number.isNaN(utcMidnight)) return false;
    const midnight = utcMidnight - offsetAt(utcMidnight, timeZone) * MINUTE;
    return offsetAt(midnight, timeZone) > offsetAt(midnight + 24 * 60 * MINUTE, timeZone);
}
