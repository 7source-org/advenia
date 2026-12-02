"use client";

import { useId, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { Schedule, ScheduleKey } from "@/features/schedules/schemas";
import { saveCoverageAction } from "./actions";

type Props = {
    churchId: string;
    schedule: ScheduleKey;
    position: Schedule["positions"][number];
    version: string;
};

export function CoverageForm({ churchId, schedule, position, version }: Props) {
    const id = useId();
    const t = useTranslations("Schedules");
    const [pending, startTransition] = useTransition();
    return (
        <form
            className="flex flex-wrap items-end gap-2"
            action={(data) =>
                startTransition(async () => {
                    const target = data.get("target");
                    const targetOverride = target === "" ? null : Number(target);
                    const result = await saveCoverageAction(
                        churchId,
                        schedule,
                        { positionId: position.positionId, targetOverride },
                        version,
                    );
                    if (result.ok) toast.success(t("saved"));
                    else toast.error(result.error);
                })
            }>
            <Field className="w-fit">
                <FieldLabel htmlFor={id}>{t("targetOverride")}</FieldLabel>
                <Input
                    id={id}
                    name="target"
                    type="number"
                    min={1}
                    max={2147483647}
                    step={1}
                    defaultValue={position.targetOverride ?? ""}
                    disabled={pending}
                />
            </Field>
            <Button type="submit" variant="outline" disabled={pending}>
                {t("saveTarget")}
            </Button>
        </form>
    );
}
