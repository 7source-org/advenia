import type { Conflict } from "@/features/schedules/schemas";

/** The fields `MyConflictList` shows of a Conflict of the person's own. */
export type OwnConflict =
    | Extract<Conflict, { kind: "unavailable" }>
    | Pick<Extract<Conflict, { kind: "assigned" }>, "kind" | "assignmentId" | "ministryName" | "serviceName">;

export function toOwnConflict(conflict: Conflict): OwnConflict {
    if (conflict.kind === "unavailable") return { kind: "unavailable", unavailabilityId: conflict.unavailabilityId };
    const { kind, assignmentId, ministryName, serviceName } = conflict;
    return { kind, assignmentId, ministryName, serviceName };
}
