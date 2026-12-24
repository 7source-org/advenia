import { expect, it } from "vitest";
import { clocksGoBackOn } from "./clock-change";

it.each([
    ["2028-11-05", "America/New_York", true],
    ["2028-11-04", "America/New_York", false],
    ["2028-11-06", "America/New_York", false],
    // They go forward: an hour is skipped, none happens twice
    ["2028-03-12", "America/New_York", false],
    ["2028-04-02", "Australia/Sydney", true],
    ["2028-04-01", "Australia/Sydney", false],
    // Where they went back at midnight, the last hour of the day before happened twice
    ["2019-02-16", "America/Sao_Paulo", true],
    ["2019-02-17", "America/Sao_Paulo", false],
    ["2028-11-05", "America/Sao_Paulo", false],
    ["", "America/New_York", false],
])("on %s in %s: %s", (date, zone, goBack) => {
    expect(clocksGoBackOn(date, zone)).toBe(goBack);
});
