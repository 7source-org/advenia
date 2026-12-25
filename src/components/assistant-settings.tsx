"use client";
import { ActionFailure, toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormDialog, useDialogForm } from "@/components/form-dialog";
import { PendingButton } from "@/components/pending-button";
import { useAssistantSave, useChurchAssistantSave } from "@/components/use-assistant-save";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
    assistantAccessSchema,
    assistantIdentityForm,
    assistantPreferencesForm,
    type AccessChange,
    type Identity,
    type Safeguards,
    type Budget,
    type Retention,
} from "@/features/assistant/schemas";
import { BudgetForm } from "@/components/assistant/budget-form";
import { SafeguardsForm } from "@/components/assistant/safeguards-form";
import { RetentionForm } from "@/components/assistant/retention-form";
import { keptBy } from "@/components/assistant/settings-card";
import type { Paginated } from "@/lib/api/pagination";
import { authClient } from "@/lib/auth/client";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { usePageForm } from "@/hooks/use-page-form";
import type { ConfirmResult } from "@/hooks/use-confirm";

type Access = z.infer<typeof assistantAccessSchema>;
/** The fields of the first card; the others of the record are of the cards below it */
type IdentityFields = Pick<Identity, "enabled" | "knowledge" | "name" | "greeting" | "tone" | "instructions" | "information" | "support">;

const identityFields = ({ enabled, knowledge, name, greeting, tone, instructions, information, support }: IdentityFields) => ({
    enabled,
    knowledge,
    name,
    greeting,
    tone,
    instructions,
    information,
    support,
});

export function IdentityForm({
    churchId,
    initial,
    version,
    knowledgeStatus,
    instanceEnabled,
}: {
    churchId: string;
    initial: IdentityFields;
    version: string;
    knowledgeStatus: "ready" | "modelRequired" | "vectorRequired";
    instanceEnabled: boolean;
}) {
    const k = useTranslations("Knowledge");
    const t = useTranslations("Assistant");
    const errors = useTranslations("Errors");
    const validation = useTranslations("Validation");
    const save = useChurchAssistantSave(churchId);
    const form = useForm<IdentityFields>({
        resolver: zodResolver(assistantIdentityForm(validation)),
        defaultValues: identityFields(initial),
    });
    const page = usePageForm(
        form,
        { id: churchId, values: identityFields(initial), version },
        { focus: "name", fieldOfCode: { AI_EMBEDDING_REQUIRED: "knowledge", AI_VECTOR_REQUIRED: "knowledge" } },
    );
    async function submit(input: IdentityFields) {
        await page.save(
            (version) => save(input, version),
            (saved) => ({ values: identityFields(saved), version: saved.updatedAt }),
        );
    }
    const checkbox = (name: "enabled" | "knowledge", label: string, disabled: boolean) => (
        <Controller
            name={name}
            control={form.control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id={name}
                            ref={field.ref}
                            aria-labelledby={`${name}-label`}
                            aria-invalid={fieldState.invalid}
                            disabled={disabled}
                            checked={field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                            onBlur={field.onBlur}
                        />
                        <FieldLabel id={`${name}-label`} htmlFor={name}>
                            {label}
                        </FieldLabel>
                    </div>
                    <FieldError errors={[fieldState.error]} />
                </Field>
            )}
        />
    );
    return (
        <Card className="max-w-2xl">
            <CardContent>
                <form method="post" noValidate onSubmit={form.handleSubmit(submit)} className="space-y-4">
                    {!instanceEnabled && <p>{errors("codes.AI_DISABLED")}</p>}
                    {checkbox("enabled", t("enabled"), !instanceEnabled && !initial.enabled)}
                    {checkbox("knowledge", k("enable"), knowledgeStatus !== "ready" && !initial.knowledge)}
                    {knowledgeStatus !== "ready" && (
                        <p className="text-muted-foreground text-sm">
                            {errors(knowledgeStatus === "modelRequired" ? "codes.AI_EMBEDDING_REQUIRED" : "codes.AI_VECTOR_REQUIRED")}
                        </p>
                    )}
                    {(["name", "greeting", "tone", "instructions", "information", "support"] as const).map((key) => (
                        <Controller
                            key={key}
                            name={key}
                            control={form.control}
                            render={({ field, fieldState }) => {
                                const Control = key === "instructions" || key === "information" ? Textarea : Input;
                                return (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor={key}>{t(key)}</FieldLabel>
                                        <Control {...field} id={key} required={key === "name"} aria-invalid={fieldState.invalid} />
                                        <FieldError errors={[fieldState.error]} />
                                    </Field>
                                );
                            }}
                        />
                    ))}
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <PendingButton type="submit" pending={form.formState.isSubmitting} className="hover:bg-primary hover:underline">
                        {t("save")}
                    </PendingButton>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}

type ChurchCardProps<T> = { churchId: string; values: Partial<T>; instance: T; version: string };

/** A Church's own monthly limits, never above the Instance's caps. */
export function ChurchBudget({ churchId, values, instance, version }: ChurchCardProps<Budget>) {
    const save = useChurchAssistantSave(churchId);
    return (
        <BudgetForm
            id={churchId}
            values={{ limits: values }}
            version={version}
            instance={instance}
            onSave={async ({ limits }, version) => keptBy(await save({ budget: limits }, version), (saved) => ({ limits: saved.budget }))}
        />
    );
}

/** A Church's own safeguards, lower than the Instance's ceilings. */
export function ChurchSafeguards({ churchId, values, instance, version }: ChurchCardProps<Safeguards>) {
    const save = useChurchAssistantSave(churchId);
    return (
        <SafeguardsForm
            id={churchId}
            values={values}
            version={version}
            instance={instance}
            onSave={async (safeguards, version) => keptBy(await save({ safeguards }, version), (saved) => saved.safeguards)}
        />
    );
}

/** A Church's shorter retention of assistant messages and summaries. */
export function ChurchRetention({ churchId, values, instance, version }: ChurchCardProps<Retention>) {
    const save = useChurchAssistantSave(churchId);
    return (
        <RetentionForm
            id={churchId}
            values={values}
            version={version}
            instance={instance}
            onSave={async (retention, version) => keptBy(await save({ retention }, version), (saved) => saved.retention)}
        />
    );
}

/** What each confirmed act on a Person's own access says and sends. */
const confirmations = {
    clear: { description: "erase", change: { preferences: null } },
    clearMemory: { description: "clearMemoryHelp", change: { clearMemory: true } },
    withdraw: { description: "revokeHelp", change: { accepted: false } },
    revoke: { description: "revokeHelp", change: { accepted: false } },
} as const satisfies Record<string, { description: string; change: AccessChange }>;

function PreferencesForm({
    preferences,
    busy,
    onSave,
    onConfirm,
}: {
    preferences: string;
    busy: boolean;
    onSave: (preferences: string) => Promise<ConfirmResult>;
    onConfirm: (confirmation: "clear" | "clearMemory") => void;
}) {
    const t = useTranslations("Assistant");
    const validation = useTranslations("Validation");
    const form = useForm({ resolver: zodResolver(assistantPreferencesForm(validation)), values: { preferences } });
    const { isDirty, isSubmitting } = form.formState;
    useDialogForm({ dirty: isDirty, saving: isSubmitting });
    async function submit(input: { preferences: string }) {
        if (!input.preferences) return onConfirm("clear");
        const result = await onSave(input.preferences);
        if (!result.ok) applyRefusal(form, result);
    }
    return (
        <form method="post" noValidate className="space-y-3" onSubmit={form.handleSubmit(submit)}>
            <Controller
                name="preferences"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor="preferences">{t("preferences")}</FieldLabel>
                        <Textarea {...field} id="preferences" aria-invalid={fieldState.invalid} />
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                )}
            />
            <ActionFailure failure={failureOf(form)} />
            <div className="flex flex-wrap gap-2">
                <PendingButton type="submit" pending={isSubmitting} disabled={busy} className="hover:bg-primary hover:underline">
                    {t("save")}
                </PendingButton>
                <Button type="button" variant="outline" disabled={busy} onClick={() => onConfirm("clear")}>
                    {t("clear")}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => onConfirm("clearMemory")}>
                    {t("clearMemory")}
                </Button>
            </div>
        </form>
    );
}

/** Keeps the dialog open while a button of its own, outside the form, saves. */
function Saving({ busy }: { busy: boolean }) {
    useDialogForm({ dirty: false, saving: busy });
    return null;
}

/** Sends the e-mail that verifies the person's address, once at a time. */
function VerifyEmail({ email }: { email: string }) {
    const t = useTranslations("Assistant");
    const authRefusal = useAuthRefusal();
    const [pending, start] = useTransition();
    return (
        <PendingButton
            variant="outline"
            className="self-start"
            pending={pending}
            onClick={() =>
                start(async () => {
                    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: "/settings/assistant" });
                    if (error) toastFailure(authRefusal(error));
                    else toast.success(t("sent"));
                })
            }>
            {t("verify")}
        </PendingButton>
    );
}

function AccessHeader({ column }: { column: "church" | "person" | "manage" }) {
    const t = useTranslations("Assistant");
    return t(column);
}

const accessColumnsFor = (open: (access: Access) => void): DataTableColumn<Access>[] => [
    { accessorKey: "churchName", header: () => <AccessHeader column="church" /> },
    { accessorKey: "personName", header: () => <AccessHeader column="person" /> },
    {
        id: "access",
        header: () => <AccessHeader column="manage" />,
        cell: ({ row }) => (
            <Button variant="outline" onClick={() => open(row.original)}>
                {row.original.name}
            </Button>
        ),
    },
];

export function AccessTable({ links, unverified }: { links: Paginated<Access>; unverified?: string }) {
    const t = useTranslations("Assistant");
    const errors = useTranslations("Errors");
    const [selected, setSelected] = useState<Access>();
    const { busy: changing, save, send } = useAssistantSave();
    const [saving, setSaving] = useState(false);
    const busy = changing || saving;
    const router = useRouter();
    const [confirmation, setConfirmation] = useState<keyof typeof confirmations>();
    // The button that started what is saving: only it shows so
    const [acting, setActing] = useState<"access" | "pause">();
    const url = "/api/v1/me/assistant/" + selected?.id;
    function changed(body: unknown) {
        const next = assistantAccessSchema.parse(body);
        setSelected((current) => (current?.id === next.id ? next : current));
        router.refresh();
    }
    function change(act: NonNullable<typeof acting>, input: AccessChange) {
        if (!selected) return;
        setActing(act);
        save(url, selected.updatedAt, input, changed);
    }
    const columns = useMemo(() => accessColumnsFor(setSelected), []);
    return (
        <>
            <p>{t("guardianHelp")}</p>
            {unverified && <VerifyEmail email={unverified} />}
            <AddressDataTable columns={columns} data={links.data} pagination={links.pagination} emptyMessage={t("empty")} />
            {selected && (
                <FormDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) {
                            setSelected(undefined);
                            setConfirmation(undefined);
                        }
                    }}
                    className="max-h-[90dvh] overflow-y-auto">
                    <Saving busy={changing} />
                    <DialogHeader>
                        <DialogTitle>{[selected.name, selected.churchName, selected.personName].join(" · ")}</DialogTitle>
                        <DialogDescription>{t("disclosure")}</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        {selected.support && <p className="break-words">{[t("support"), selected.support].join(" · ")}</p>}
                        <p role="status">{t(selected.eligible ? "active" : "inactive")}</p>
                        {!selected.available && <p>{t("unavailable")}</p>}
                        {selected.minor && !selected.guardian && !selected.accepted ? (
                            <p>{errors("codes.AI_GUARDIAN")}</p>
                        ) : (
                            <PendingButton
                                variant="outline"
                                pending={busy && acting === "access"}
                                disabled={busy || (!selected.accepted && !selected.available)}
                                onClick={() =>
                                    selected.accepted
                                        ? setConfirmation(selected.guardian ? "withdraw" : "revoke")
                                        : change("access", { accepted: true })
                                }>
                                {t(
                                    selected.guardian
                                        ? selected.accepted
                                            ? "withdraw"
                                            : "authorize"
                                        : selected.accepted
                                          ? "revoke"
                                          : "accept",
                                )}
                            </PendingButton>
                        )}
                        {!selected.guardian && (
                            <>
                                <div>
                                    <PendingButton
                                        variant="outline"
                                        pending={busy && acting === "pause"}
                                        disabled={busy}
                                        onClick={() => change("pause", { optOut: !selected.optOut })}>
                                        {t(selected.optOut ? "resume" : "pause")}
                                    </PendingButton>
                                </div>
                                {selected.accepted && (
                                    <PreferencesForm
                                        preferences={selected.preferences ?? ""}
                                        busy={busy}
                                        onSave={async (preferences) => {
                                            setSaving(true);
                                            const result = await send(url, selected.updatedAt, { preferences }, changed);
                                            setSaving(false);
                                            return result;
                                        }}
                                        onConfirm={setConfirmation}
                                    />
                                )}
                            </>
                        )}
                    </div>
                    {confirmation && (
                        <ConfirmDialog
                            open
                            title={t(confirmation)}
                            description={t(confirmations[confirmation].description)}
                            destructive
                            onOpenChange={(open) => {
                                if (!open) setConfirmation(undefined);
                            }}
                            onConfirm={() => send(url, selected.updatedAt, confirmations[confirmation].change, changed)}
                        />
                    )}
                </FormDialog>
            )}
        </>
    );
}
