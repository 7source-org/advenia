"use client";

import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Ref, memo, useId, useImperativeHandle, useRef, useState } from "react";
import { Controller, type FieldErrors, useFormContext, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type SelectableServiceMinistry, type ServicePlanInput, coverageTargetSchema } from "@/features/services/schemas";
import { useStableActions } from "@/hooks/use-stable-actions";
import { PlanPosition } from "./plan-position";
import type { ExistingPlanMinistry, PlanForm } from "./service-plan";

type ServicePlanFieldProps = {
    availableMinistries: readonly SelectableServiceMinistry[];
    /** The plan being edited: it may have Ministries and Positions no longer offered */
    initialPlan?: readonly ExistingPlanMinistry[];
    /** The targets a Service inherits from its series, by Position */
    seriesOverrides?: Readonly<Record<string, number>>;
    mode: "service" | "series";
};

type PlanEditorProps = ServicePlanFieldProps & {
    onChange: (next: ServicePlanInput) => void;
    /** The form's errors for the plan: its own message, and those of each Ministry and Position by index. */
    errors?: FieldErrors<PlanForm>["ministries"];
    /** What the form focuses when it refuses the plan: the first invalid Coverage target. */
    ref?: Ref<{ focus: () => void }>;
};

/** The form's `ministries`: which Ministries and Positions serve, and how many people each Position needs. */
export function ServicePlanField(props: ServicePlanFieldProps) {
    const { control } = useFormContext<PlanForm>();
    return (
        <Controller
            name="ministries"
            control={control}
            render={({ field, formState }) => (
                <PlanEditor {...props} ref={field.ref} onChange={field.onChange} errors={formState.errors.ministries} />
            )}
        />
    );
}

/** Memoized: the field around it renders with every key typed in a target, which only that target needs to show. */
const PlanEditor = memo(function PlanEditor({
    availableMinistries,
    initialPlan,
    seriesOverrides,
    mode,
    onChange,
    errors,
    ref,
}: PlanEditorProps) {
    const t = useTranslations("Services");
    const tValidation = useTranslations("Validation");
    const id = useId();
    const listRef = useRef<HTMLUListElement>(null);
    const { control, getValues } = useFormContext<PlanForm>();
    // Who is in the plan, without the targets: each Position reads its own
    const plan = useWatch({
        control,
        name: "ministries",
        compute: (ministries: ServicePlanInput) =>
            ministries.map(({ ministryId, positions }) => ({ ministryId, positionIds: positions.map(({ positionId }) => positionId) })),
    });
    const [isValidTarget] = useState(() => {
        const schema = coverageTargetSchema(tValidation).nullish();
        return (target: unknown) => schema.safeParse(target).success;
    });
    const fieldId = (ministryId: string, positionId: string) => `${id}-${ministryId}-${positionId}`;

    useImperativeHandle(ref, () => ({
        // The form focuses before the errors render, so the invalid ones come from the value and the order from the page
        focus() {
            const invalid = new Set(
                getValues("ministries").flatMap(({ ministryId, positions }) =>
                    positions
                        .filter(({ coverageOverride }) => !isValidTarget(coverageOverride))
                        .map(({ positionId }) => `${fieldId(ministryId, positionId)}-target`),
                ),
            );
            const inputs = listRef.current?.querySelectorAll("input") ?? [];
            [...inputs].find((input) => invalid.has(input.id))?.focus();
        },
    }));

    const availableById = new Map(availableMinistries.map((ministry) => [ministry.ministryId, ministry]));
    const initialById = new Map((initialPlan ?? []).map((ministry) => [ministry.ministryId, ministry]));
    const includedIds = new Set(plan.map(({ ministryId }) => ministryId));
    const selectItems = availableMinistries
        .filter(({ ministryId }) => !includedIds.has(ministryId))
        .map(({ ministryId, name }) => ({ value: ministryId, label: name }));

    function changePositions(ministryId: string, change: (positions: PlanPositions) => PlanPositions) {
        onChange(
            getValues("ministries").map((item) => (item.ministryId === ministryId ? { ...item, positions: change(item.positions) } : item)),
        );
    }

    const { toggle, setTarget } = useStableActions({
        toggle: (ministryId: string, positionId: string, checked: boolean) =>
            changePositions(ministryId, (positions) => {
                const others = positions.filter((position) => position.positionId !== positionId);
                return checked ? [...others, { positionId, coverageOverride: null }] : others;
            }),
        setTarget: (ministryId: string, positionId: string, target: number | null) =>
            changePositions(ministryId, (positions) =>
                positions.map((position) => (position.positionId === positionId ? { ...position, coverageOverride: target } : position)),
            ),
    });

    function addMinistry(ministryId: string | null) {
        const ministry = ministryId && availableById.get(ministryId);
        if (!ministry || includedIds.has(ministryId)) return;
        const positions = ministry.positions.map(({ positionId }) => ({ positionId, coverageOverride: null }));
        onChange([...getValues("ministries"), { ministryId, positions }]);
    }

    return (
        <fieldset className="space-y-3">
            <legend className="text-base font-medium">{t("planMinistries")}</legend>
            {availableMinistries.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("planNoChurchMinistries")}</p>
            ) : (
                selectItems.length > 0 && (
                    <Field>
                        <FieldLabel htmlFor={`${id}-add-ministry`}>{t("addMinistry")}</FieldLabel>
                        <Select items={selectItems} value={null} onValueChange={addMinistry}>
                            <SelectTrigger id={`${id}-add-ministry`} className="w-full">
                                <SelectValue placeholder={t("selectMinistry")} />
                            </SelectTrigger>
                            <SelectContent>
                                {selectItems.map(({ value, label }) => (
                                    <SelectItem key={value} value={value}>
                                        {label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                )
            )}
            {plan.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("planEmpty")}</p>
            ) : (
                <ul ref={listRef} className="space-y-3">
                    {plan.map(({ ministryId, positionIds }, index) => {
                        const initial = initialById.get(ministryId);
                        const offered = availableById.get(ministryId)?.positions ?? [];
                        const offeredIds = new Set(offered.map(({ positionId }) => positionId));
                        const kept = (initial?.positions ?? []).filter(({ positionId }) => !offeredIds.has(positionId));
                        const reviewById = new Map(
                            (initial?.positions ?? [])
                                .filter(({ needsReview }) => needsReview)
                                .map(({ positionId, archived }) => [
                                    positionId,
                                    archived ? ("archived" as const) : ("superseded" as const),
                                ]),
                        );
                        const ministryName = availableById.get(ministryId)?.name ?? initial?.name ?? ministryId;

                        return (
                            <li key={ministryId} className="space-y-2 rounded-lg border p-3">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-base font-semibold">{ministryName}</span>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t("removeMinistry", { name: ministryName })}
                                        onClick={() => onChange(getValues("ministries").filter((item) => item.ministryId !== ministryId))}>
                                        <XIcon />
                                    </Button>
                                </div>
                                <div className="space-y-2">
                                    {[...offered, ...kept].map((position) => (
                                        <PlanPosition
                                            key={position.positionId}
                                            id={fieldId(ministryId, position.positionId)}
                                            ministryId={ministryId}
                                            ministryName={ministryName}
                                            position={position}
                                            selected={positionIds.includes(position.positionId)}
                                            review={reviewById.get(position.positionId)}
                                            seriesTarget={seriesOverrides?.[position.positionId]}
                                            mode={mode}
                                            error={
                                                errors?.[index]?.positions?.[positionIds.indexOf(position.positionId)]?.coverageOverride
                                                    ?.message
                                            }
                                            isValidTarget={isValidTarget}
                                            onToggle={toggle}
                                            onTarget={setTarget}
                                        />
                                    ))}
                                </div>
                                {positionIds.length === 0 && (
                                    <FieldError errors={[{ message: tValidation("servicePlanPositionsRequired") }]} />
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {errors?.message && <FieldError errors={[{ message: errors.message }]} />}
        </fieldset>
    );
});

type PlanPositions = ServicePlanInput[number]["positions"];
