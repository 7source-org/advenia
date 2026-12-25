/** Cookie with the time zone detected in the browser (set by TimeZoneDetector). */
export const TIME_ZONE_COOKIE = "tz";

/**
 * Whether the value is an IANA time zone the runtime knows (e.g. "America/Sao_Paulo"). An offset ("+03:00"), which the
 * runtime takes too, is none: it names no place and knows no clock change.
 */
export function isTimeZone(value: unknown): value is string {
    if (typeof value !== "string" || !value || /^[+-]/.test(value)) return false;
    try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

/**
 * Every IANA time zone supported by the runtime, sorted, including "UTC" and the one already `chosen`, which another runtime
 * may list under its other name ("Asia/Calcutta", "Asia/Kolkata").
 */
export function listTimeZones(chosen?: string | null): string[] {
    return [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), ...(chosen ? [chosen] : [])])].sort();
}
