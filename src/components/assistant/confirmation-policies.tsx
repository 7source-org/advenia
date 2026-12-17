"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAssistantSave } from "@/components/use-assistant-save";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
    confirmationModes,
    defaultConfirmationMinutes,
    effectiveMode,
    operationGroups,
    operationNames,
    operations,
    type ConfirmationMode,
    type OperationName,
} from "@/features/assistant/operations";

type Policies = Partial<Record<OperationName, ConfirmationMode>>;

/**
 * How the Church confirms each assistant operation, and how long a confirmation waits. Only what differs from the
 * shipped defaults is saved, so a default keeps following Advenia; restoring the defaults clears every choice.
 */
export function ConfirmationPolicies({
    churchId,
    policies,
    minutes,
    version,
}: {
    churchId: string;
    policies: Policies;
    minutes: number;
    version: string;
}) {
    const t = useTranslations("AssistantPolicies");
    const id = useId();
    const router = useRouter();
    const { busy, save } = useAssistantSave();
    const [chosen, setChosen] = useState<Record<OperationName, ConfirmationMode>>(
        () =>
            Object.fromEntries(operationNames.map((name) => [name, policies[name] ?? operations[name].mode])) as Record<
                OperationName,
                ConfirmationMode
            >,
    );
    const [expiry, setExpiry] = useState(String(minutes));
    const [restoring, setRestoring] = useState(false);
    const url = "/api/v1/churches/" + churchId + "/assistant";
    const changed = Object.fromEntries(
        operationNames.filter((name) => chosen[name] !== operations[name].mode).map((name) => [name, chosen[name]]),
    );
    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form
                    method="post"
                    className="flex flex-col gap-5"
                    onSubmit={(event) => {
                        event.preventDefault();
                        save(url, version, { policies: changed, confirmationMinutes: Number(expiry) }, () => router.refresh());
                    }}>
                    {operationGroups.map((group) => (
                        <fieldset key={group} className="flex flex-col gap-2">
                            <legend className="mb-1 text-sm font-semibold">{t(`groups.${group}`)}</legend>
                            {operationNames
                                .filter((name) => operations[name].group === group)
                                .map((name) => {
                                    const label = `${id}-${name}`;
                                    const modes = name === "read" ? (["auto", "disabled"] as const) : confirmationModes;
                                    const items = Object.fromEntries(modes.map((mode) => [mode, t(`modes.${mode}`)]));
                                    // A session rule overrides a lower choice: say so next to it.
                                    const raised = effectiveMode({ [name]: chosen[name] }, name) !== chosen[name];
                                    return (
                                        <div key={name} className="grid items-center gap-1 sm:grid-cols-[1fr_14rem] sm:gap-3">
                                            <div>
                                                <p id={label} className="text-sm">
                                                    {t(`operations.${name}`)}
                                                </p>
                                                {raised && <p className="text-xs text-muted-foreground">{t("sessionOnly")}</p>}
                                            </div>
                                            <Select
                                                items={items}
                                                value={chosen[name]}
                                                onValueChange={(value) =>
                                                    setChosen((current) => ({ ...current, [name]: value as ConfirmationMode }))
                                                }>
                                                <SelectTrigger aria-labelledby={label} className="w-full" size="sm">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {modes.map((mode) => (
                                                        <SelectItem key={mode} value={mode}>
                                                            {items[mode]}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    );
                                })}
                        </fieldset>
                    ))}
                    <Field>
                        <FieldLabel htmlFor={`${id}-minutes`}>{t("minutes")}</FieldLabel>
                        <Input
                            id={`${id}-minutes`}
                            type="number"
                            min={1}
                            max={1440}
                            required
                            className="max-w-32"
                            value={expiry}
                            onChange={(event) => setExpiry(event.target.value)}
                        />
                        <FieldDescription>{t("minutesHint")}</FieldDescription>
                    </Field>
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" disabled={busy}>
                            {t("save")}
                        </Button>
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setRestoring(true)}>
                            {t("restore")}
                        </Button>
                    </div>
                </form>
                <ConfirmDialog
                    open={restoring}
                    onOpenChange={setRestoring}
                    title={t("restoreTitle")}
                    description={t("restoreDescription", { minutes: defaultConfirmationMinutes })}
                    confirmLabel={t("restoreConfirm")}
                    onConfirm={async () => {
                        save(url, version, { policies: {}, confirmationMinutes: defaultConfirmationMinutes }, () => router.refresh());
                        setRestoring(false);
                    }}
                />
            </CardContent>
        </Card>
    );
}
