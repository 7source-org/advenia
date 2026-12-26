import { useFormatter, useTranslations } from "next-intl";
import { memo, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { RowVerb } from "@/components/row-verb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { SelectableServicePosition, ServicePlanInput } from "@/features/services/schemas";
import type { PlanForm } from "./service-plan";

type TargetProps = {
    /** Prefix of the ids of its controls */
    id: string;
    ministryId: string;
    ministryName: string;
    position: SelectableServicePosition;
    /** What a Service inherits from its series, before the Position's own default */
    seriesTarget?: number;
    mode: "service" | "series";
    error?: string;
    isValidTarget: (target: unknown) => boolean;
    onTarget: (ministryId: string, positionId: string, target: number | null) => void;
};

type PlanPositionProps = TargetProps & {
    selected: boolean;
    /** Why it needs a look: it is no longer offered as it was */
    review?: "archived" | "superseded";
    onToggle: (ministryId: string, positionId: string, checked: boolean) => void;
};

/** A Position of the plan. Memoized: after a refusal every key brings new errors to the whole plan, and few of them change. */
export const PlanPosition = memo(function PlanPosition({ selected, review, onToggle, ...target }: PlanPositionProps) {
    const t = useTranslations("Services");
    const { id, ministryId, position, error } = target;
    const name = usePositionName(position);

    return (
        <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
                {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                <Checkbox
                    id={id}
                    aria-labelledby={`${id}-label`}
                    checked={selected}
                    onCheckedChange={(checked) => onToggle(ministryId, position.positionId, checked === true)}
                />
                <FieldLabel id={`${id}-label`} htmlFor={id} className="font-normal">
                    {name}
                </FieldLabel>
                {review && <Badge variant="secondary">{t(review === "archived" ? "positionArchived" : "positionSuperseded")}</Badge>}
            </div>
            {selected && <PlanTarget {...target} />}
            {selected && error && <FieldError id={`${id}-error`} className="w-full text-right" errors={[{ message: error }]} />}
        </div>
    );
});

function usePositionName({ implicit, name }: SelectableServicePosition) {
    const t = useTranslations("Positions");
    return implicit ? t("implicit") : (name ?? "");
}

/** How many people the Position needs. It reads its own target, so that typing it renders nothing else. */
function PlanTarget({ id, ministryId, ministryName, position, seriesTarget, mode, error, isValidTarget, onTarget }: TargetProps) {
    const t = useTranslations("Services");
    const format = useFormatter();
    const name = usePositionName(position);
    const { positionId } = position;
    const { control } = useFormContext<PlanForm>();
    const target = useWatch({
        control,
        name: "ministries",
        compute: (plan: ServicePlanInput) =>
            plan.find((ministry) => ministry.ministryId === ministryId)?.positions.find((item) => item.positionId === positionId)
                ?.coverageOverride ?? null,
    });
    // What was typed, as it was typed: empty or refused, it is not the number in the plan
    const [typed, setTyped] = useState<string>();
    const inherited = seriesTarget ?? position.defaultCoverage;

    function source() {
        if (target !== null && isValidTarget(target)) {
            return mode === "series" ? t("coverageSourceSeries", { count: format.number(target) }) : t("coverageSourceService");
        }
        return t(seriesTarget === undefined ? "coverageSourcePosition" : "coverageSourceSeries", { count: format.number(inherited) });
    }

    return (
        <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{source()}</span>
            <Input
                id={`${id}-target`}
                type="number"
                min={1}
                step={1}
                className="h-8 w-20 tabular-nums"
                aria-label={t("coverageTarget", { position: name, ministry: ministryName })}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
                value={typed ?? String(target ?? inherited)}
                onChange={({ target: { value, validity } }) => {
                    setTyped(value);
                    // Empty means "use the default"; text that is not a number also reads as empty, but is refused
                    onTarget(ministryId, positionId, validity.badInput ? Number.NaN : value === "" ? null : Number(value));
                }}
            />
            {target !== null && (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                        setTyped(undefined);
                        onTarget(ministryId, positionId, null);
                    }}>
                    <RowVerb of={`${ministryName} — ${name}`}>{t("resetCoverage")}</RowVerb>
                </Button>
            )}
        </div>
    );
}
