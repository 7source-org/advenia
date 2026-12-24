import type { SwapAssignmentSnapshot } from "@/features/swaps/schemas";

/** The fields that say an Assignment in one line: Service, date, hours and Position. */
export type AssignmentLine = {
    positionName: string | null;
    service: Pick<SwapAssignmentSnapshot["service"], "name" | "localDate" | "startTime" | "endTime" | "endsNextDay">;
};

export function toAssignmentLine({ positionName, service }: AssignmentLine): AssignmentLine {
    const { name, localDate, startTime, endTime, endsNextDay } = service;
    return { positionName, service: { name, localDate, startTime, endTime, endsNextDay } };
}
