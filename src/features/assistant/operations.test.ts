import { describe, expect, it } from "vitest";
import { effectiveMode, operations, stricter } from "./operations";

describe("assistant operations", () => {
    it("ships the specified defaults", () => {
        expect(
            [operations.read, operations.record_my_unavailability, operations.assign_in_draft, operations.auto_fill_drafts].map(
                (o) => o.mode,
            ),
        ).toEqual(["auto", "auto", "auto", "auto"]);
        expect([operations.publish_schedule, operations.cancel_service, operations.send_consent_requests].map((o) => o.mode)).toEqual([
            "conversation",
            "conversation",
            "conversation",
        ]);
        expect([operations.remove_person, operations.set_church_administrator, operations.export_church].map((o) => o.mode)).toEqual([
            "authenticated",
            "authenticated",
            "authenticated",
        ]);
    });

    it("follows the Church's policy, never below what a session rule demands", () => {
        expect(effectiveMode({}, "publish_schedule")).toBe("conversation");
        expect(effectiveMode({ publish_schedule: "auto" }, "publish_schedule")).toBe("auto");
        expect(effectiveMode({ remove_person: "auto" }, "remove_person")).toBe("authenticated");
        expect(effectiveMode({ remove_person: "conversation" }, "remove_person")).toBe("authenticated");
        expect(effectiveMode({ remove_person: "disabled" }, "remove_person")).toBe("disabled");
        // Reads are never confirmed: they run, or the Church turns them off.
        expect(effectiveMode({ read: "authenticated" }, "read")).toBe("auto");
        expect(effectiveMode({ read: "disabled" }, "read")).toBe("disabled");
    });

    it("orders modes by what they ask of the Person", () => {
        expect(stricter("authenticated", "conversation")).toBe(true);
        expect(stricter("disabled", "authenticated")).toBe(true);
        expect(stricter("auto", "conversation")).toBe(false);
        expect(stricter("conversation", "conversation")).toBe(false);
    });
});
