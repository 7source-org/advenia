import type { ServicePlanInput, ServicePlanMinistry, ServiceSeriesPlanMinistry } from "@/features/services/schemas";

export type ExistingPlanMinistry = ServicePlanMinistry | ServiceSeriesPlanMinistry;

/** The plan, in any form that has one. */
export type PlanForm = { ministries: ServicePlanInput };

export function planToInput(ministries: readonly ExistingPlanMinistry[]): ServicePlanInput {
    return ministries.map((ministry) => ({
        ministryId: ministry.ministryId,
        positions: ministry.positions.map((position) => ({
            positionId: position.positionId,
            coverageOverride: position.coverageOverride,
        })),
    }));
}

function normalizePlanSignature(plan: ServicePlanInput): string {
    return plan
        .map(
            (ministry) =>
                `${ministry.ministryId}[${ministry.positions
                    .map((position) => `${position.positionId}:${position.coverageOverride ?? ""}`)
                    .toSorted()
                    .join(",")}]`,
        )
        .toSorted()
        .join("|");
}

export function samePlanInput(a: ServicePlanInput, b: ServicePlanInput): boolean {
    return normalizePlanSignature(a) === normalizePlanSignature(b);
}

export type ServiceFormValues = Readonly<Record<string, unknown>> & { ministries?: ServicePlanInput };

/** Whether a Service's or a series' form holds what it opened with. The plan's order says nothing. */
export function sameServiceForm(values: { ministries?: unknown }, initial: ServiceFormValues): boolean {
    const now = values as ServiceFormValues;
    return (
        Object.keys(initial).every((field) => field === "ministries" || now[field] === initial[field]) &&
        samePlanInput(now.ministries ?? [], initial.ministries ?? [])
    );
}
