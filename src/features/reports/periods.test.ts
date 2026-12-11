import { describe, expect, it } from "vitest";
import { reportPresets } from "./periods";

describe("reportPresets", () => {
    it("gives the dates each preset covers from the Church's today", () => {
        expect(reportPresets("2028-11-15")).toEqual([
            { key: "thisMonth", from: "2028-11-01", to: "2028-11-30" },
            { key: "nextMonth", from: "2028-12-01", to: "2028-12-31" },
            { key: "thisQuarter", from: "2028-10-01", to: "2028-12-31" },
            { key: "thisYear", from: "2028-01-01", to: "2028-12-31" },
        ]);
    });

    it("rolls next month over the year and handles February in a leap year", () => {
        expect(reportPresets("2028-12-31")[1]).toEqual({ key: "nextMonth", from: "2029-01-01", to: "2029-01-31" });
        expect(reportPresets("2028-01-20")[1]).toEqual({ key: "nextMonth", from: "2028-02-01", to: "2028-02-29" });
        expect(reportPresets("2028-02-01")[2]).toEqual({ key: "thisQuarter", from: "2028-01-01", to: "2028-03-31" });
    });
});
