import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, type NotificationKind, type NotifiedAssignment } from "./schemas";
import { welcomeSubjectOf } from "./welcome-subject";

const assignment = (status?: NotifiedAssignment["status"]): NotifiedAssignment => ({
    assignmentId: "one",
    service: "Sabbath worship",
    ministry: "Music",
    position: null,
    startsAt: "2028-11-04T12:00:00.000Z",
    endsAt: "2028-11-04T13:30:00.000Z",
    timeZone: "America/Sao_Paulo",
    change: "added",
    status,
});

describe("The Welcome subject of a Notification", () => {
    it("is stated for every kind, with everything confirmed: only the reminder and the accepted request have one", () => {
        const content = { assignments: [assignment("confirmed"), assignment("confirmed")] };
        const withSubject: Partial<Record<NotificationKind, string>> = { reminder: "schedules", swapAccepted: "swaps" };

        for (const kind of NOTIFICATION_KINDS) expect([kind, welcomeSubjectOf(kind, content)]).toEqual([kind, withSubject[kind] ?? null]);
    });

    it.each([
        ["one of three pending", [assignment("confirmed"), assignment("pending"), assignment("confirmed")]],
        ["one whose state was not recorded", [assignment("confirmed"), assignment()]],
        ["no Assignment", []],
    ])("is none for a reminder with %s", (_, assignments) => {
        expect(welcomeSubjectOf("reminder", { assignments })).toBeNull();
    });

    it("is none for a reminder with all it lists confirmed and another Assignment of the Service pending", () => {
        expect(welcomeSubjectOf("reminder", { assignments: [assignment("confirmed")], othersPending: true })).toBeNull();
    });
});
