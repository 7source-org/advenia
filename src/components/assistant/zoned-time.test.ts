import { describe, expect, it } from "vitest";
import { utcToZoned, zonedToUtc } from "./zoned-time";

describe("validity times in the person's time zone", () => {
    it("reads a wall time in the zone, not in UTC", () => {
        expect(zonedToUtc("2026-12-19T19:30", "America/Sao_Paulo")).toBe("2026-12-19T22:30:00.000Z");
        expect(zonedToUtc("2026-07-01T09:00", "Europe/Lisbon")).toBe("2026-07-01T08:00:00.000Z");
        expect(zonedToUtc("", "UTC")).toBeNull();
    });
    it("shows an instant as the zone's wall time", () => {
        expect(utcToZoned("2026-12-19T22:30:00.000Z", "America/Sao_Paulo")).toBe("2026-12-19T19:30");
        expect(utcToZoned(null, "UTC")).toBe("");
    });
    it("moves a wall time skipped by daylight saving forward, and round-trips both sides of a change", () => {
        expect(zonedToUtc("2026-03-08T02:30", "America/New_York")).toBe("2026-03-08T07:30:00.000Z");
        for (const local of ["2026-03-08T01:30", "2026-03-08T03:30", "2026-11-01T00:30"])
            expect(utcToZoned(zonedToUtc(local, "America/New_York"), "America/New_York")).toBe(local);
    });
});
