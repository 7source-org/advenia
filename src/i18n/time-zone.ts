/** Cookie with the time zone detected in the browser (set by TimeZoneDetector). */
export const TIME_ZONE_COOKIE = "tz";

/** Whether the value is an IANA time zone the runtime knows (e.g. "America/Sao_Paulo"). */
export function isTimeZone(value: unknown): value is string {
    if (typeof value !== "string" || !value) return false;
    try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

/** Every IANA time zone supported by the runtime, sorted, including "UTC". */
export function listTimeZones(): string[] {
    return [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])].sort();
}
