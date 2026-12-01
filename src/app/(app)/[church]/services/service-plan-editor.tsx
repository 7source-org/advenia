"use client";

import { XIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type {
    SelectableServiceMinistry,
    ServicePlanInput,
    ServicePlanMinistry,
    ServiceSeriesPlanMinistry,
} from "@/features/services/schemas";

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

export function ServicePlanEditor({
    id,
    availableMinistries,
    value,
    onChange,
    initialPlan,
    seriesOverrides,
    mode,
    error,
}: {
    id: string;
    availableMinistries: readonly SelectableServiceMinistry[];
    value: ServicePlanInput;
    onChange: (next: ServicePlanInput) => void;
    initialPlan?: readonly ExistingPlanMinistry[];
    seriesOverrides?: Readonly<Record<string, number>>;
    mode: "service" | "series";
    error?: string;
}) {
    const t = useTranslations("Services");
    const tPositions = useTranslations("Positions");
    const tValidation = useTranslations("Validation");
    const format = useFormatter();
    const [draftTargets, setDraftTargets] = useState<Record<string, string>>({});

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

    function setCoverage(ministryId: string, positionId: string, raw: string) {
        const key = `${ministryId}:${positionId}`;
        setDraftTargets((prev) => ({ ...prev, [key]: raw }));
        const trimmed = raw.trim();
        const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
        onChange(
            value.map((item) => {
                if (item.ministryId !== ministryId) return item;
                return {
                    ...item,
                    positions: item.positions.map((pos) => (pos.positionId === positionId ? { ...pos, coverageOverride: parsed } : pos)),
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
                <ul className="space-y-3">
                    {value.map((entry) => {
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
                                                            {hasOverride
                                                                ? mode === "series"
                                                                    ? t("coverageSourceSeries", {
                                                                          count: format.number(
                                                                              Number.isFinite(selected.coverageOverride)
                                                                                  ? selected.coverageOverride!
                                                                                  : inheritedCoverage,
                                                                          ),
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
                                                            type="number"
                                                            min={1}
                                                            step={1}
                                                            className="h-8 w-20"
                                                            aria-label={t("coverageTarget", { position: positionLabel })}
                                                            value={inputValue}
                                                            onChange={(event) =>
                                                                setCoverage(entry.ministryId, pos.positionId, event.target.value)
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
            {error && <FieldError errors={[{ message: error }]} />}
        </fieldset>
    );
}
