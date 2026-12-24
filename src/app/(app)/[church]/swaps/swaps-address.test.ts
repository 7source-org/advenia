import { describe, expect, it } from "vitest";
import { queueHref, readAddress } from "./swaps-address";

describe("the address of Swaps", () => {
    it.each([
        [{}, "queue"],
        [{ request: "r1" }, "queue"],
        [{ request: "r1", new: "1", assignmentId: "a1" }, "queue"],
        [{ new: "0" }, "queue"],
        [{ new: "1" }, "composer"],
        [{ assignmentId: "a1" }, "composer"],
        [{ targetAssignmentId: "b1" }, "composer"],
    ])("%o opens the %s", (search, screen) => {
        expect(readAddress(search).screen).toBe(screen);
    });

    it("proposes a Swap for a colleague's Assignment, whatever the kind says", () => {
        expect(readAddress({ new: "1", kind: "handover" })).toMatchObject({ kind: "handover" });
        expect(readAddress({ new: "1", kind: "handover", targetAssignmentId: "b1" })).toMatchObject({ kind: "swap" });
    });

    it("names only the filters in use, and no Ministry among the person's own requests", () => {
        expect(queueHref("central", { scope: "mine", ministryId: "m1", status: "all", page: 1 })).toBe("/central/swaps");
        expect(queueHref("central", { scope: "church", ministryId: "m1", status: "pending", page: 2 }, "r1")).toBe(
            "/central/swaps?scope=church&ministryId=m1&status=pending&page=2&request=r1",
        );
    });
});
