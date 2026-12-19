// Wall time in a person's time zone (`datetime-local` values) to and from UTC instants, without a date library in the
// browser bundle.

const parts = (zone: string) =>
    new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });

/** The wall time an instant shows in a zone, as `YYYY-MM-DDTHH:mm:ss` read as if it were UTC (milliseconds). */
function wallClock(instant: number, zone: string) {
    const value = Object.fromEntries(
        parts(zone)
            .formatToParts(new Date(instant))
            .map(({ type, value }) => [type, value]),
    );
    return Date.UTC(+value.year!, +value.month! - 1, +value.day!, +value.hour!, +value.minute!, +value.second!);
}

/** `2026-12-19T19:30` in `zone` as an ISO 8601 UTC instant; empty stays null. A skipped hour moves forward. */
export function zonedToUtc(local: string, zone: string): string | null {
    if (!local) return null;
    const wanted = Date.parse(local.length === 16 ? local + ":00Z" : local + "Z");
    if (Number.isNaN(wanted)) return null;
    // The offsets in force a day before and after: the first one that shows this wall time wins (the earlier of a
    // repeated hour); in a skipped hour, none does and the offset before the change moves it forward.
    const day = 86_400_000;
    const offsets = [wanted - day, wanted + day].map((at) => wallClock(at, zone) - at);
    const instant = offsets.map((offset) => wanted - offset).find((at) => wallClock(at, zone) === wanted) ?? wanted - offsets[0]!;
    return new Date(instant).toISOString();
}

/** An ISO 8601 instant as the `datetime-local` value (minutes) it shows in `zone`; null stays empty. */
export function utcToZoned(iso: string | null | undefined, zone: string): string {
    if (!iso) return "";
    return new Date(wallClock(Date.parse(iso), zone)).toISOString().slice(0, 16);
}
