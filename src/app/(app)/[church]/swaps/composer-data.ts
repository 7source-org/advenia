import type { ChurchContext } from "@/features/churches/service";
import type { SwapAssignmentSnapshot, SwapOptions } from "@/features/swaps/schemas";
import { getSwapOptions, listMyInitiableAssignments, resolveTargetAssignmentMinistryId } from "@/features/swaps/service";
import { ApiError } from "@/lib/api/errors";
import { toOwnConflict } from "../schedules/own-conflict";
import { toAssignmentLine } from "./assignment-line";
import type { ComposerAddress } from "./swaps-address";

const toOwnAssignment = (assignment: SwapAssignmentSnapshot & { ministry: { name: string } }) => ({
    id: assignment.id,
    ministryName: assignment.ministry.name,
    ...toAssignmentLine(assignment),
});

/** One of the person's own Assignments, as the composer offers it. */
export type OwnAssignment = ReturnType<typeof toOwnAssignment>;

/** Who can be asked for one Assignment, with only what the composer shows or sends back. */
export function toComposerOptions({ assignment, blocker, swapTargets, handoverRecipients }: SwapOptions) {
    return {
        assignmentId: assignment.id,
        publishedAt: assignment.publishedAt.toISOString(),
        blocker,
        swapTargets: swapTargets.map((target) => ({
            assignmentId: target.assignmentId,
            publishedAt: target.publishedAt.toISOString(),
            personName: target.person.name,
            conflicts: target.conflicts.map(toOwnConflict),
            ...toAssignmentLine(target),
        })),
        handoverRecipients: handoverRecipients.map(({ personId, name }) => ({ personId, name })),
    };
}

export type ComposerOptions = ReturnType<typeof toComposerOptions>;
export type SwapTarget = ComposerOptions["swapTargets"][number];
export type HandoverRecipient = ComposerOptions["handoverRecipients"][number];

/** Null when the Assignment can no longer be offered, or changed meanwhile: the composer says so, or asks again. */
async function firstOptions(context: ChurchContext, assignmentId: string) {
    try {
        return toComposerOptions(await getSwapOptions(context, { assignmentId }));
    } catch (error) {
        if (error instanceof ApiError && error.status < 500) return null;
        throw error;
    }
}

/**
 * What the composer opens with: the Assignments the person may offer, the one chosen and who can be asked for it. The
 * caller has already checked `church:swaps`; the options are read only for an Assignment of the person's own.
 */
export async function readComposer(context: ChurchContext, address: ComposerAddress) {
    const { kind, targetAssignmentId } = address;
    const asked = address.assignmentId ? firstOptions(context, address.assignmentId) : null;
    const [initiable, targetMinistryId, askedOptions] = await Promise.all([
        listMyInitiableAssignments(context),
        targetAssignmentId ? (address.ministryId ?? resolveTargetAssignmentMinistryId(context, targetAssignmentId)) : null,
        asked,
    ]);
    const sameMinistry = targetMinistryId ? initiable.filter(({ ministry }) => ministry.ministryId === targetMinistryId) : initiable;
    // The Assignment of the address even when it can no longer be swapped: the composer says so
    const assignmentId = address.assignmentId ?? sameMinistry.at(0)?.id ?? null;
    return {
        kind,
        assignmentId,
        targetAssignmentId: targetAssignmentId ?? null,
        assignments: (sameMinistry.length > 0 ? sameMinistry : initiable).map(toOwnAssignment),
        options: address.assignmentId || !assignmentId ? askedOptions : await firstOptions(context, assignmentId),
    };
}

export type ComposerData = Awaited<ReturnType<typeof readComposer>>;
