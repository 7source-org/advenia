import { expect, test } from "vitest";
import type { MyNotification } from "@/features/notifications/schemas";
import { toBellNotification } from "./bell-notification";

const baseNotification: MyNotification = {
    id: "n1",
    kind: "assignments",
    church: { id: "c1", slug: "central", name: "Central Church" },
    assignments: [
        {
            assignmentId: "a1",
            service: "Sabbath Worship",
            ministry: "Music",
            position: "Piano",
            startsAt: "2028-11-04T09:00:00.000Z",
            endsAt: "2028-11-04T10:30:00.000Z",
            localDate: "2028-11-04",
            timeZone: "America/Sao_Paulo",
            change: "added",
            previous: { position: "Vocals", startsAt: "2028-11-04T08:00:00.000Z", endsAt: "2028-11-04T09:30:00.000Z" },
            person: "Grace Wanjiru",
            status: "pending",
        },
        {
            assignmentId: "a2",
            service: "Evening Service",
            ministry: "Sound",
            position: null,
            startsAt: "2028-11-11T18:00:00.000Z",
            endsAt: "2028-11-11T19:30:00.000Z",
            timeZone: "America/Sao_Paulo",
            change: "changed",
            person: "Samuel Singer",
            status: "confirmed",
        },
    ],
    summary: "Updated retention policy",
    notes: [{ ministry: "Music", note: "Arrive 30 minutes early" }],
    days: 3,
    deadline: "2028-11-01",
    swap: {
        requestId: "req-1",
        kind: "handover",
        ministry: "Music",
        counterpart: "Esther Akinyi",
        requester: "Grace Wanjiru",
        recipient: "Samuel Singer",
        voidReason: "serviceCancelled",
    },
    churchExport: { id: "exp-1", expiresAt: "2028-12-01T00:00:00.000Z" },
    readAt: null,
    createdAt: new Date("2028-10-25T12:00:00.000Z"),
};

test("a bell Notification has only the fields the bell shows", () => {
    expect(toBellNotification(baseNotification)).toStrictEqual({
        id: "n1",
        kind: "assignments",
        path: "/central",
        churchName: "Central Church",
        count: 2,
        assignmentsChanged: true,
        swapKind: null,
        voidReason: null,
        firstAssignment: {
            role: "Music · Piano",
            startsAt: "2028-11-04T09:00:00.000Z",
            localDate: "2028-11-04",
            timeZone: "America/Sao_Paulo",
        },
        read: false,
        createdAt: "2028-10-25T12:00:00.000Z",
    });
});

test("maps paths, counts and kind-specific fields without leaking swap names or export expiry", () => {
    expect(toBellNotification({ ...baseNotification, kind: "swapVoided" })).toStrictEqual({
        id: "n1",
        kind: "swapVoided",
        path: "/central/swaps?request=req-1",
        churchName: "Central Church",
        count: null,
        assignmentsChanged: false,
        swapKind: "handover",
        voidReason: "serviceCancelled",
        firstAssignment: {
            role: "Music · Piano",
            startsAt: "2028-11-04T09:00:00.000Z",
            localDate: "2028-11-04",
            timeZone: "America/Sao_Paulo",
        },
        read: false,
        createdAt: "2028-10-25T12:00:00.000Z",
    });

    expect(
        toBellNotification({
            ...baseNotification,
            kind: "churchExportReady",
            assignments: [],
            readAt: new Date("2028-10-26T00:00:00.000Z"),
        }),
    ).toStrictEqual({
        id: "n1",
        kind: "churchExportReady",
        path: "/central/settings?tab=export&export=exp-1",
        churchName: "Central Church",
        count: null,
        assignmentsChanged: false,
        swapKind: null,
        voidReason: null,
        firstAssignment: null,
        read: true,
        createdAt: "2028-10-25T12:00:00.000Z",
    });

    expect(toBellNotification({ ...baseNotification, kind: "consentRequest", assignments: [] }).path).toBe("/settings/churches/c1");
    expect(toBellNotification({ ...baseNotification, kind: "reminder" }).count).toBe(3);
    expect(
        toBellNotification({
            ...baseNotification,
            kind: "declines",
            assignments: [
                { ...baseNotification.assignments[0]!, change: "declined" },
                { ...baseNotification.assignments[1]!, change: "kept" },
            ],
        }),
    ).toMatchObject({ path: "/central/schedules", count: 1 });
});
