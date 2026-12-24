"use client";

import { XIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { type Ref, useImperativeHandle, useRef, useState } from "react";
import type { FieldErrors } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
    type SelectableServiceMinistry,
    type ServicePlanInput,
    type ServicePlanMinistry,
    type ServiceSeriesPlanMinistry,
    coverageTargetSchema,
} from "@/features/services/schemas";

/** The form's errors for the plan: its own message, and those of each Ministry and Position by index. */
type ServicePlanErrors = FieldErrors<{ ministries: ServicePlanInput }>["ministries"];

type ExistingPlanMinistry = ServicePlanMinistry | ServiceSeriesPlanMinistry;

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

type ServiceFormValues = Readonly<Record<string, unknown>> & { ministries?: ServicePlanInput };

/** Whether a Service's or a series' form holds what it opened with. The plan's order says nothing. */
export function sameServiceForm(values: { ministries?: unknown }, initial: ServiceFormValues): boolean {
    const now = values as ServiceFormValues;
    return (
        Object.keys(initial).every((field) => field === "ministries" || now[field] === initial[field]) &&
        samePlanInput(now.ministries ?? [], initial.ministries ?? [])
    );
}

export function ServicePlanEditor({
    id,
    availableMinistries,
    value,
    onChange,
    initialPlan,
    seriesOverrides,
    mode,
    errors,
    ref,
}: {
    id: string;
    availableMinistries: readonly SelectableServiceMinistry[];
    value: ServicePlanInput;
    onChange: (next: ServicePlanInput) => void;
    initialPlan?: readonly ExistingPlanMinistry[];
    seriesOverrides?: Readonly<Record<string, number>>;
    mode: "service" | "series";
    errors?: ServicePlanErrors;
    /** What the form focuses when it refuses the plan: the first invalid Coverage target. */
    ref?: Ref<{ focus: () => void }>;
}) {
    const t = useTranslations("Services");
    const tPositions = useTranslations("Positions");
    const tValidation = useTranslations("Validation");
    const format = useFormatter();
    const [draftTargets, setDraftTargets] = useState<Record<string, string>>({});
    const listRef = useRef<HTMLUListElement>(null);
    const targetId = (ministryId: string, positionId: string) => `${id}-${ministryId}-${positionId}-target`;
    const targetSchema = coverageTargetSchema(tValidation).nullish();
    const isValidTarget = (target: number | null | undefined) => targetSchema.safeParse(target).success;

    useImperativeHandle(ref, () => ({
        // The form focuses before the errors render, so the invalid ones come from the value and the order from the page
        focus() {
            const invalid = new Set(
                value.flatMap(({ ministryId, positions }) =>
                    positions
                        .filter(({ coverageOverride }) => !isValidTarget(coverageOverride))
                        .map(({ positionId }) => targetId(ministryId, positionId)),
                ),
            );
            const inputs = listRef.current?.querySelectorAll("input") ?? [];
            [...inputs].find((input) => invalid.has(input.id))?.focus();
        },
    }));

    const availableById = new Map(availableMinistries.map((ministry) => [ministry.ministryId, ministry]));
    const initialById = new Map((initialPlan ?? []).map((ministry) => [ministry.ministryId, ministry]));
    const includedIds = new Set(value.map((item) => item.ministryId));
    const remaining = availableMinistries.filter((ministry) => !includedIds.has(ministry.ministryId));
    const selectItems = remaining.map((ministry) => ({ value: ministry.ministryId, label: ministry.name }));

    function addMinistry(ministryId: string | null) {
        if (!ministryId) return;
        const ministry = availableById.get(ministryId);
        if (!ministry || includedIds.has(ministryId)) return;
        onChange([
            ...value,
            {
                ministryId,
                positions: ministry.positions.map((pos) => ({ positionId: pos.positionId, coverageOverride: null })),
            },
        ]);
    }

    function removeMinistry(ministryId: string) {
        setDraftTargets((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith(`${ministryId}:`))));
        onChange(value.filter((item) => item.ministryId !== ministryId));
    }

    function clearDraftTarget(key: string) {
        setDraftTargets((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
    }

    function togglePosition(ministryId: string, positionId: string, checked: boolean) {
        if (!checked) clearDraftTarget(`${ministryId}:${positionId}`);
        onChange(
            value.map((item) => {
                if (item.ministryId !== ministryId) return item;
                if (checked) {
                    if (item.positions.some((p) => p.positionId === positionId)) return item;
                    return { ...item, positions: [...item.positions, { positionId, coverageOverride: null }] };
                }
                return { ...item, positions: item.positions.filter((p) => p.positionId !== positionId) };
            }),
        );
    }

    function setCoverage(ministryId: string, positionId: string, input: HTMLInputElement) {
        const key = `${ministryId}:${positionId}`;
        setDraftTargets((prev) => ({ ...prev, [key]: input.value }));
        // Empty means "use the default"; text that is not a number also reads as empty, but is refused
        const target = input.validity.badInput ? Number.NaN : input.value === "" ? null : Number(input.value);
        onChange(
            value.map((item) => {
                if (item.ministryId !== ministryId) return item;
                return {
                    ...item,
                    positions: item.positions.map((pos) => (pos.positionId === positionId ? { ...pos, coverageOverride: target } : pos)),
                };
            }),
        );
    }

    function resetCoverage(ministryId: string, positionId: string) {
        clearDraftTarget(`${ministryId}:${positionId}`);
        onChange(
            value.map((item) => {
                if (item.ministryId !== ministryId) return item;
                return {
                    ...item,
                    positions: item.positions.map((pos) => (pos.positionId === positionId ? { ...pos, coverageOverride: null } : pos)),
                };
            }),
        );
    }

    return (
        <fieldset className="space-y-3">
            <legend className="text-sm font-medium">{t("planMinistries")}</legend>
            {availableMinistries.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("planNoChurchMinistries")}</p>
            ) : (
                remaining.length > 0 && (
                    <Field>
                        <FieldLabel htmlFor={`${id}-add-ministry`}>{t("addMinistry")}</FieldLabel>
                        <Select items={selectItems} value={null} onValueChange={addMinistry}>
                            <SelectTrigger id={`${id}-add-ministry`} className="w-full">
                                <SelectValue placeholder={t("selectMinistry")} />
                            </SelectTrigger>
                            <SelectContent>
                                {selectItems.map(({ value: ministryId, label }) => (
                                    <SelectItem key={ministryId} value={ministryId}>
                                        {label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                )
            )}
            {value.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("planEmpty")}</p>
            ) : (
                <ul ref={listRef} className="space-y-3">
                    {value.map((entry, entryIndex) => {
                        const available = availableById.get(entry.ministryId);
                        const initial = initialById.get(entry.ministryId);
                        const ministryName = available?.name ?? initial?.name ?? entry.ministryId;
                        const selectedById = new Map(entry.positions.map((pos) => [pos.positionId, pos]));
                        const initialPosById = new Map((initial?.positions ?? []).map((pos) => [pos.positionId, pos]));
                        const displayedPositions = [
                            ...(available?.positions ?? []),
                            ...(initial?.positions ?? [])
                                .filter((pos) => !(available?.positions ?? []).some((a) => a.positionId === pos.positionId))
                                .map((pos) => ({
                                    positionId: pos.positionId,
                                    name: pos.name,
                                    implicit: pos.implicit,
                                    defaultCoverage: pos.defaultCoverage,
                                })),
                        ];

                        return (
                            <li key={entry.ministryId} className="space-y-2 rounded-lg border p-3">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-sm font-semibold">{ministryName}</span>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t("removeMinistry", { name: ministryName })}
                                        onClick={() => removeMinistry(entry.ministryId)}>
                                        <XIcon />
                                    </Button>
                                </div>
                                <div className="space-y-2">
                                    {displayedPositions.map((pos) => {
                                        const selected = selectedById.get(pos.positionId);
                                        const initialPos = initialPosById.get(pos.positionId);
                                        const positionLabel = pos.implicit ? tPositions("implicit") : (pos.name ?? "");
                                        const labelId = `${id}-${entry.ministryId}-${pos.positionId}-label`;
                                        const key = `${entry.ministryId}:${pos.positionId}`;
                                        const seriesCoverage = seriesOverrides?.[pos.positionId];
                                        const inheritedCoverage = seriesCoverage ?? pos.defaultCoverage;
                                        const hasOverride = selected?.coverageOverride !== null && selected?.coverageOverride !== undefined;
                                        const usesOverride = hasOverride && isValidTarget(selected.coverageOverride);
                                        const targetError =
                                            errors?.[entryIndex]?.positions?.[
                                                entry.positions.findIndex(({ positionId }) => positionId === pos.positionId)
                                            ]?.coverageOverride;
                                        const inputId = targetId(entry.ministryId, pos.positionId);
                                        const inputValue =
                                            key in draftTargets
                                                ? draftTargets[key]
                                                : String(hasOverride ? selected.coverageOverride : inheritedCoverage);

                                        return (
                                            <div key={pos.positionId} className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                    <Checkbox
                                                        checked={Boolean(selected)}
                                                        onCheckedChange={(checked) =>
                                                            togglePosition(entry.ministryId, pos.positionId, checked === true)
                                                        }
                                                        aria-labelledby={labelId}
                                                    />
                                                    <span id={labelId} className="text-sm">
                                                        {positionLabel}
                                                    </span>
                                                    {initialPos?.needsReview && (
                                                        <Badge variant="secondary">
                                                            {t(initialPos.archived ? "positionArchived" : "positionSuperseded")}
                                                        </Badge>
                                                    )}
                                                </div>
                                                {selected && (
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-xs text-muted-foreground">
                                                            {usesOverride
                                                                ? mode === "series"
                                                                    ? t("coverageSourceSeries", {
                                                                          count: format.number(selected.coverageOverride!),
                                                                      })
                                                                    : t("coverageSourceService")
                                                                : seriesCoverage !== undefined
                                                                  ? t("coverageSourceSeries", {
                                                                        count: format.number(inheritedCoverage),
                                                                    })
                                                                  : t("coverageSourcePosition", {
                                                                        count: format.number(inheritedCoverage),
                                                                    })}
                                                        </span>
                                                        <Input
                                                            id={inputId}
                                                            type="number"
                                                            min={1}
                                                            step={1}
                                                            className="h-8 w-20"
                                                            aria-label={t("coverageTarget", { position: positionLabel })}
                                                            aria-invalid={Boolean(targetError)}
                                                            aria-describedby={targetError ? `${inputId}-error` : undefined}
                                                            value={inputValue}
                                                            onChange={(event) =>
                                                                setCoverage(entry.ministryId, pos.positionId, event.target)
                                                            }
                                                        />
                                                        {hasOverride && (
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="sm"
                                                                onClick={() => resetCoverage(entry.ministryId, pos.positionId)}>
                                                                {t("resetCoverage")}
                                                            </Button>
                                                        )}
                                                    </div>
                                                )}
                                                {selected && targetError && (
                                                    <FieldError
                                                        id={`${inputId}-error`}
                                                        className="w-full text-right"
                                                        errors={[targetError]}
                                                    />
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                                {entry.positions.length === 0 && (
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
}
