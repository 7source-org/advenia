"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CONFIRMATION_DEADLINE_MAX_DAYS, confirmationDeadlineInputSchema } from "@/features/churches/schemas";
import { updateConfirmationDeadlineAction } from "./actions";

const DEFAULT_DEADLINE_DAYS = 2;

export function ChurchConfirmationDeadlineSettings({
    churchId,
    version,
    initial,
    canEdit,
}: {
    churchId: string;
    version: string;
    initial: number | null;
    canEdit: boolean;
}) {
    const t = useTranslations("ChurchSettings");
    const validation = useTranslations("Validation");
    const router = useRouter();
    const [enabled, setEnabled] = useState(initial !== null);
    const [days, setDays] = useState(String(initial ?? DEFAULT_DEADLINE_DAYS));
    const [error, setError] = useState<string | null>(null);
    const [pending, start] = useTransition();

    const parsedDays = enabled ? Number(days) : null;
    const isDirty = (enabled ? parsedDays : null) !== initial;

    function save(event: React.FormEvent) {
        event.preventDefault();
        const candidate = enabled ? (days.trim() === "" ? Number.NaN : Number(days)) : null;
        const checked = confirmationDeadlineInputSchema(validation).safeParse(candidate);
        if (!checked.success) {
            setError(checked.error.issues[0]?.message ?? validation("confirmationDeadlineDaysInvalid"));
            return;
        }
        setError(null);
        start(async () => {
            const result = await updateConfirmationDeadlineAction(churchId, checked.data, version);
            if (!result.ok) {
                toast.error(result.error);
                return;
            }
            toast.success(t("confirmationDeadlineSaved"));
            router.refresh();
        });
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("confirmationDeadlineTitle")}</CardTitle>
                <CardDescription>{t("confirmationDeadlineDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                {canEdit ? (
                    <form onSubmit={save} className="flex flex-col gap-4">
                        <div className="flex items-center gap-2">
                            <Checkbox
                                id="confirmation-deadline-enabled"
                                aria-labelledby="confirmation-deadline-enabled-label"
                                checked={enabled}
                                disabled={pending}
                                onCheckedChange={(checked) => {
                                    setEnabled(checked === true);
                                    setError(null);
                                }}
                            />
                            <Label id="confirmation-deadline-enabled-label" htmlFor="confirmation-deadline-enabled">
                                {t("confirmationDeadlineEnable")}
                            </Label>
                        </div>
                        {enabled && (
                            <Field className="max-w-xs">
                                <FieldLabel htmlFor="confirmation-deadline-days">{t("confirmationDeadlineDaysLabel")}</FieldLabel>
                                <Input
                                    id="confirmation-deadline-days"
                                    type="number"
                                    min={1}
                                    max={CONFIRMATION_DEADLINE_MAX_DAYS}
                                    step={1}
                                    value={days}
                                    disabled={pending}
                                    onChange={(event) => {
                                        setDays(event.target.value);
                                        setError(null);
                                    }}
                                />
                                {error && <FieldError>{error}</FieldError>}
                            </Field>
                        )}
                        <p className="text-sm text-muted-foreground">{t("confirmationDeadlineHint")}</p>
                        <div>
                            <Button type="submit" disabled={pending || !isDirty}>
                                {pending ? t("saving") : t("confirmationDeadlineSave")}
                            </Button>
                        </div>
                    </form>
                ) : (
                    <div className="space-y-2 text-sm">
                        <p className="font-medium">
                            {initial === null
                                ? t("confirmationDeadlineDisabled")
                                : t("confirmationDeadlineReadOnlyValue", { count: initial })}
                        </p>
                        <p className="text-muted-foreground">{t("confirmationDeadlineHint")}</p>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
