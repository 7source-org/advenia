import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
    type HoldingUnavailability,
    type IntervalService,
    appliesTo,
    intervalsOverlap,
    isoDateOf,
    nextLocalDate,
    previousLocalDate,
    serviceIntervalOf,
    servicesOverlap,
    subtractLocalDays,
} from "./intervals";

const localDateArb = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 11, 31) }).map((ms) => isoDateOf(new Date(ms)));

const pad2 = (n: number) => String(n).padStart(2, "0");
const timeArb = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad2(h)}:${pad2(m)}`);

const serviceArb: fc.Arbitrary<IntervalService> = fc
    .record({
        id: fc.uuid(),
        localDate: localDateArb,
        startTime: timeArb,
        endTime: timeArb,
        endsNextDay: fc.boolean(),
        timeStatus: fc.constantFrom<"resolved" | "pending">("resolved", "pending"),
        status: fc.constantFrom<"scheduled" | "cancelled">("scheduled", "cancelled"),
    })
    .filter((s) => (s.endsNextDay ? s.endTime > "00:00" : s.endTime > s.startTime));

describe("unavailability intervals properties", () => {
    it("round-trips nextLocalDate, previousLocalDate and subtractLocalDays across all dates", () => {
        fc.assert(
            fc.property(localDateArb, fc.integer({ min: 0, max: 400 }), (date, days) => {
                expect(previousLocalDate(nextLocalDate(date))).toBe(date);
                expect(nextLocalDate(previousLocalDate(date))).toBe(date);
                expect(subtractLocalDays(date, 0)).toBe(date);
                expect(subtractLocalDays(nextLocalDate(date), 1)).toBe(date);
                expect(subtractLocalDays(date, days) <= date).toBe(true);
            }),
            { numRuns: 100 },
        );
    });

    it("treats intervalsOverlap as symmetric and strictly half-open at touching boundaries", () => {
        fc.assert(
            fc.property(localDateArb, timeArb, timeArb, timeArb, (date, t1, t2, t3) => {
                const sorted = [t1, t2, t3].sort();
                const a: readonly [string, string] = [`${date}T${sorted[0]}`, `${date}T${sorted[1]}`];
                const b: readonly [string, string] = [`${date}T${sorted[1]}`, `${date}T${sorted[2]}`];
                expect(intervalsOverlap(a, b)).toBe(false);
                expect(intervalsOverlap(b, a)).toBe(false);
            }),
            { numRuns: 100 },
        );
    });

    it("keeps servicesOverlap symmetric and reflexive for non-empty services", () => {
        fc.assert(
            fc.property(serviceArb, serviceArb, (a, b) => {
                expect(servicesOverlap(a, b)).toBe(servicesOverlap(b, a));
                expect(servicesOverlap(a, a)).toBe(true);
                const [start, end] = serviceIntervalOf(a);
                expect(start < end).toBe(true);
            }),
            { numRuns: 100 },
        );
    });

    it("always matches an all-day unavailability on the service's start date or overnight continuation date", () => {
        fc.assert(
            fc.property(serviceArb, (service) => {
                const sameDay: HoldingUnavailability = {
                    id: "u-same",
                    kind: "dates",
                    startDate: service.localDate,
                    endDate: service.localDate,
                    weekday: null,
                    startTime: null,
                    endTime: null,
                };
                expect(appliesTo(sameDay, service)).toBe(true);

                const nextDay: HoldingUnavailability = {
                    id: "u-next",
                    kind: "dates",
                    startDate: nextLocalDate(service.localDate),
                    endDate: nextLocalDate(service.localDate),
                    weekday: null,
                    startTime: null,
                    endTime: null,
                };
                const nextDaySatisfied = !(service.timeStatus === "resolved" && service.endsNextDay) || appliesTo(nextDay, service);
                expect(nextDaySatisfied).toBe(true);
            }),
            { numRuns: 100 },
        );
    });

    it("never matches a date-range unavailability that ends before the service starts or starts after it ends", () => {
        fc.assert(
            fc.property(serviceArb, fc.integer({ min: 1, max: 30 }), (service, gapDays) => {
                const before: HoldingUnavailability = {
                    id: "u-before",
                    kind: "dates",
                    startDate: subtractLocalDays(service.localDate, gapDays + 5),
                    endDate: subtractLocalDays(service.localDate, gapDays),
                    weekday: null,
                    startTime: null,
                    endTime: null,
                };
                expect(appliesTo(before, service)).toBe(false);

                const afterStart = nextLocalDate(service.endsNextDay ? nextLocalDate(service.localDate) : service.localDate);
                const after: HoldingUnavailability = {
                    id: "u-after",
                    kind: "dates",
                    startDate: afterStart,
                    endDate: nextLocalDate(afterStart),
                    weekday: null,
                    startTime: null,
                    endTime: null,
                };
                expect(appliesTo(after, service)).toBe(false);
            }),
            { numRuns: 100 },
        );
    });
});
