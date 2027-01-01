"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { SettingField } from "@/components/setting-field";
import { useChurchAssistantSave } from "@/components/use-assistant-save";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import { numberText } from "@/lib/number-text";

type Policies = Partial<Record<OperationName, ConfirmationMode>>;
type Settings = { policies: Policies; confirmationMinutes: number };
type Entered = Record<OperationName, ConfirmationMode> & { minutes: string };

const enteredFrom = ({ policies, confirmationMinutes }: Settings) =>
    ({
        ...Object.fromEntries(operationNames.map((name) => [name, policies[name] ?? operations[name].mode])),
        minutes: String(confirmationMinutes),
    }) as Entered;

const typedSchema = (validation: ReturnType<typeof useTranslations<"Validation">>) =>
    z.object({
        ...(Object.fromEntries(operationNames.map((name) => [name, z.enum(confirmationModes)])) as unknown as Record<
            OperationName,
            z.ZodType<ConfirmationMode, ConfirmationMode>
        >),
        minutes: numberText(validation, { min: 1, max: 1440, whole: true }),
    });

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
    const save = useChurchAssistantSave(churchId);
    const validation = useTranslations("Validation");
    const resolver = useMemo(() => zodResolver(typedSchema(validation)), [validation]);
    const form = useForm({ resolver, defaultValues: enteredFrom({ policies, confirmationMinutes: minutes }) });
    const page = usePageForm(
        form,
        { id: churchId, values: enteredFrom({ policies, confirmationMinutes: minutes }), version },
        { focus: "minutes" },
    );
    const [restoring, setRestoring] = useState(false);
    const pending = form.formState.isSubmitting;
    const send = (change: Settings) =>
        page.save(
            (version) => save(change, version),
            (saved) => ({ values: enteredFrom(saved), version: saved.updatedAt }),
        );

    async function submit({ minutes, ...chosen }: z.output<ReturnType<typeof typedSchema>>) {
        const policies = Object.fromEntries(
            operationNames.filter((name) => chosen[name] !== operations[name].mode).map((name) => [name, chosen[name]]),
        );
        await send({ policies, confirmationMinutes: minutes });
    }

    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle>{t("title")}</CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" noValidate className="flex flex-col gap-5" onSubmit={form.handleSubmit(submit)}>
                    {operationGroups.map((group) => (
                        <fieldset key={group} className="flex flex-col gap-2">
                            <legend className="mb-1 text-base font-semibold">{t(`groups.${group}`)}</legend>
                            {operationNames
                                .filter((name) => operations[name].group === group)
                                .map((name) => {
                                    const label = `${id}-${name}`;
                                    const modes = confirmationModes;
                                    const items = Object.fromEntries(modes.map((mode) => [mode, t(`modes.${mode}`)]));
                                    return (
                                        <Controller
                                            key={name}
                                            name={name}
                                            control={form.control}
                                            render={({ field }) => (
                                                <div className="grid items-center gap-1 sm:grid-cols-[1fr_14rem] sm:gap-3">
                                                    <div>
                                                        <p id={label} className="text-base">
                                                            {t(`operations.${name}`)}
                                                        </p>
                                                        {/* A session rule overrides a lower choice: say so next to it */}
                                                        {effectiveMode({ [name]: field.value }, name) !== field.value && (
                                                            <p className="text-sm text-muted-foreground">{t("sessionOnly")}</p>
                                                        )}
                                                    </div>
                                                    <Select items={items} value={field.value} onValueChange={field.onChange}>
                                                        <SelectTrigger
                                                            ref={field.ref}
                                                            aria-labelledby={label}
                                                            className="h-auto min-h-12 w-full whitespace-normal text-left *:data-[slot=select-value]:line-clamp-none">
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
                                            )}
                                        />
                                    );
                                })}
                        </fieldset>
                    ))}
                    <SettingField
                        name="minutes"
                        control={form.control}
                        kind="whole"
                        required
                        className="max-w-32"
                        label={t("minutes")}
                        hint={t("minutesHint")}
                    />
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <div className="flex flex-wrap gap-2">
                        <PendingButton type="submit" pending={pending}>
                            {t("save")}
                        </PendingButton>
                        <Button type="button" variant="outline" disabled={pending} onClick={() => setRestoring(true)}>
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
                    onConfirm={() => send({ policies: {}, confirmationMinutes: defaultConfirmationMinutes })}
                />
                {page.question}
            </CardContent>
        </Card>
    );
}
