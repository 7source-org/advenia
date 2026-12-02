import { describe, expect, it } from "vitest";
import { confirmationDeadlineCutoff, confirmationDeadlineDateOf, isConfirmationOverdue } from "./deadline";

describe("confirmation deadline helpers", () => {
    it("subtracts calendar days from the Service local start date", () => {
        expect(confirmationDeadlineDateOf("2028-11-04", 2)).toBe("2028-11-02");
        expect(confirmationDeadlineDateOf("2028-12-31", 2)).toBe("2028-12-29");
        expect(confirmationDeadlineDateOf("2029-01-01", 3)).toBe("2028-12-29");
    });

    it("uses local midnight at the end of the deadline date across normal days and DST transitions", () => {
        // Normal day in America/Sao_Paulo (-03:00): Thu 2028-11-02 ends at Fri 2028-11-03 00:00-03:00 = 03:00Z.
        expect(confirmationDeadlineCutoff("2028-11-02", "America/Sao_Paulo").toISOString()).toBe("2028-11-03T03:00:00.000Z");
        expect(isConfirmationOverdue("2028-11-02", "America/Sao_Paulo", new Date("2028-11-03T02:59:59.999Z"))).toBe(false);
        expect(isConfirmationOverdue("2028-11-02", "America/Sao_Paulo", new Date("2028-11-03T03:00:00.000Z"))).toBe(true);

        // Fall-back day in America/New_York (Sun 2028-11-05): ends at Mon 2028-11-06 00:00-05:00 = 05:00Z.
        expect(confirmationDeadlineCutoff("2028-11-05", "America/New_York").toISOString()).toBe("2028-11-06T05:00:00.000Z");

        // Midnight spring-forward in America/Havana (Sun 2028-03-12 skips 00:00 -> 01:00-04:00 = 05:00Z).
        expect(confirmationDeadlineCutoff("2028-03-11", "America/Havana").toISOString()).toBe("2028-03-12T05:00:00.000Z");
        expect(isConfirmationOverdue("2028-03-11", "America/Havana", new Date("2028-03-12T04:59:59.999Z"))).toBe(false);
        expect(isConfirmationOverdue("2028-03-11", "America/Havana", new Date("2028-03-12T05:00:00.000Z"))).toBe(true);

        // Disabled deadline is never overdue.
        expect(isConfirmationOverdue(null, "UTC", new Date("2030-01-01T00:00:00.000Z"))).toBe(false);
    });
});
