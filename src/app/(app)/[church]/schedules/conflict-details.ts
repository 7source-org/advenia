import type { ChurchContext } from "@/features/churches/service";
import type { Conflict } from "@/features/schedules/schemas";
import { readConflictUnavailabilities } from "@/features/unavailability/service";
import type { ConflictDetails } from "./conflict-list";

/** The period and reason behind each `unavailable` Conflict the reader may read, from the Unavailability resource. */
export async function conflictDetails(context: ChurchContext, conflicts: readonly Conflict[]): Promise<ConflictDetails> {
    const ids = [...new Set(conflicts.flatMap((conflict) => (conflict.kind === "unavailable" ? [conflict.unavailabilityId] : [])))];
    if (!ids.length) return {};
    const unavailabilities = await readConflictUnavailabilities(context, ids);
    return Object.fromEntries(unavailabilities.map((unavailability) => [unavailability.id, unavailability]));
}
