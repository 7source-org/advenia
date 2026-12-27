import { Temporal } from "@js-temporal/polyfill";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isDatePaused, occurrencePattern, weekOf } from "./series-pattern";

const plainDateArb = fc
    .record({
        year: fc.integer({ min: 2020, max: 2035 }),
        month: fc.integer({ min: 1, max: 12 }),
        day: fc.integer({ min: 1, max: 28 }),
    })
    .map(({ year, month, day }) => Temporal.PlainDate.from({ year, month, day }));

const weekdayArb = fc.integer({ min: 1, max: 7 });

describe("series-pattern properties", () => {
    it("always maps weekOf to the Monday of the same week and is idempotent", () => {
        fc.assert(
            fc.property(plainDateArb, (date) => {
                const monday = weekOf(date);
                expect(monday.dayOfWeek).toBe(1);
                expect(weekOf(monday).equals(monday)).toBe(true);
                const diff = monday.until(date, { largestUnit: "days" }).days;
                expect(diff).toBeGreaterThanOrEqual(0);
                expect(diff).toBeLessThanOrEqual(6);
            }),
            { numRuns: 100 },
        );
    });

    it("evaluates isDatePaused as half-open [startDate, endDate) and open-ended when endDate is null", () => {
        fc.assert(
            fc.property(plainDateArb, fc.integer({ min: 1, max: 60 }), (start, spanDays) => {
                const startDate = start.toString();
                const endDate = start.add({ days: spanDays }).toString();
                const inside = start.add({ days: Math.floor(spanDays / 2) }).toString();
                const before = start.subtract({ days: 1 }).toString();

                expect(isDatePaused([], inside)).toBe(false);
                expect(isDatePaused([{ startDate, endDate }], startDate)).toBe(true);
                expect(isDatePaused([{ startDate, endDate }], inside)).toBe(true);
                expect(isDatePaused([{ startDate, endDate }], endDate)).toBe(false);
                expect(isDatePaused([{ startDate, endDate }], before)).toBe(false);
                expect(isDatePaused([{ startDate, endDate: null }], endDate)).toBe(true);
            }),
            { numRuns: 100 },
        );
    });

    it("always returns a valid occurrence within the requested week on or after effectiveStartDate", () => {
        const revisionArb = fc.record({
            weekday: weekdayArb,
            effectiveDate: plainDateArb.map((d) => d.toString()),
        });

        fc.assert(
            fc.property(
                weekdayArb,
                plainDateArb,
                fc.array(revisionArb, { maxLength: 5 }),
                plainDateArb,
                (baseWeekday, startDate, rawRevisions, targetDate) => {
                    const revisions = [...rawRevisions].sort((a, b) =>
                        a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : 0,
                    );
                    const week = weekOf(targetDate);
                    const result = occurrencePattern<{ weekday: number }>(
                        {
                            weekday: baseWeekday,
                            effectiveStartDate: startDate.toString(),
                            revisions,
                        },
                        week,
                    );

                    const valid =
                        result === null ||
                        (() => {
                            const occurrenceDate = Temporal.PlainDate.from(result.localDate);
                            return (
                                result.localDate >= startDate.toString() &&
                                occurrenceDate.dayOfWeek === result.weekday &&
                                weekOf(occurrenceDate).equals(week)
                            );
                        })();
                    expect(valid).toBe(true);
                },
            ),
            { numRuns: 100 },
        );
    });
});
