import { expect, it } from "vitest";
import type { HomeSwapRequest } from "@/features/home/schemas";
import type { MyAssignment } from "@/features/schedules/schemas";
import { toAssignmentCardItem, toReceivedSwapItem, toSentSwapItem } from "./home-items";

const service = {
    id: "s1",
    name: "Sabbath",
    localDate: "2029-06-02",
    startTime: "09:00",
    endTime: "11:00",
    endsNextDay: false,
    timeZone: "America/Bahia",
    status: "scheduled",
    timeStatus: "resolved",
    hasStarted: false,
};
const assignment = { id: "a1", scheduleId: "sc1", positionId: "po1", positionName: "Operator", status: "pending", service };
const ministry = { ministryId: "m1", name: "Sound", icon: "audio-lines", color: "blue" };
const conflict = { kind: "assigned", assignmentId: "a9", ministryId: "m9", ministryName: "Music", serviceId: "s9", serviceName: "Choir" };
const swap = {
    id: "r1",
    kind: "swap",
    status: "pending",
    role: "recipient",
    ministry,
    requester: { personId: "p1", name: "Alice", photo: "/alice.jpg" },
    recipient: { personId: "p2", name: "Bob", photo: "/bob.jpg" },
    requesterAssignment: assignment,
    targetAssignment: assignment,
    reason: "Private reason",
    canAccept: true,
    canRefuse: true,
    canWithdraw: false,
    acceptBlocker: null,
    conflicts: [conflict],
} as unknown as HomeSwapRequest;

const line = {
    positionName: "Operator",
    service: { name: "Sabbath", localDate: "2029-06-02", startTime: "09:00", endTime: "11:00", endsNextDay: false },
};
const shownConflict = { kind: "assigned", assignmentId: "a9", ministryName: "Music", serviceName: "Choir" };

it("sends of a request received only what its card shows", () => {
    expect(toReceivedSwapItem(swap)).toEqual({
        id: "r1",
        kind: "swap",
        ministry: { name: "Sound", icon: "audio-lines", color: "blue" },
        requesterName: "Alice",
        requesterAssignment: line,
        targetAssignment: line,
        reason: "Private reason",
        canAccept: true,
        canRefuse: true,
        acceptBlocker: null,
        conflicts: [shownConflict],
    });
});

it("sends no name the person may not see", () => {
    expect(toReceivedSwapItem({ ...swap, requester: null })).toMatchObject({ requesterName: null });
    expect(toSentSwapItem({ ...swap, recipient: null })).toMatchObject({ recipientName: null });
});

it("sends a request made without its reason, which the card does not show", () => {
    expect(toSentSwapItem(swap)).toEqual({
        id: "r1",
        kind: "swap",
        ministry: { name: "Sound", icon: "audio-lines", color: "blue" },
        recipientName: "Bob",
        service: { name: "Sabbath", localDate: "2029-06-02" },
        canWithdraw: false,
    });
});

it("sends of an Assignment only what its card shows or sends back", () => {
    const item = toAssignmentCardItem({
        ...assignment,
        publishedAt: new Date("2029-05-01T00:00:00Z"),
        ministry,
        conflicts: [conflict],
        pendingSwap: { id: "r1", kind: "swap", role: "requester" },
    } as unknown as MyAssignment);
    expect(item).not.toHaveProperty("scheduleId");
    expect(item).not.toHaveProperty("positionId");
    expect(item.service).not.toHaveProperty("timeZone");
    expect(item.conflicts).toEqual([shownConflict]);
    expect(item.pendingSwap).toEqual({ id: "r1", kind: "swap" });
});
