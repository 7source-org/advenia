"use client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { useAssistantSave } from "@/components/use-assistant-save";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
    assistantAccessSchema,
    churchAssistantChange,
    type AccessChange,
    type Identity,
    type Safeguards,
    type Budget,
    type Retention,
} from "@/features/assistant/schemas";
import { BudgetForm } from "@/components/assistant/budget-form";
import { SafeguardsForm } from "@/components/assistant/safeguards-form";
import { RetentionForm } from "@/components/assistant/retention-form";
import type { Paginated } from "@/lib/api/pagination";
import { authClient, isLostRequest } from "@/lib/auth/client";

type Access = z.infer<typeof assistantAccessSchema>;
export function IdentityForm({
    churchId,
    initial,
    version,
    knowledgeStatus,
    instanceEnabled,
}: {
    churchId: string;
    initial: Identity;
    version: string;
    knowledgeStatus: "ready" | "modelRequired" | "vectorRequired";
    instanceEnabled: boolean;
}) {
    const k = useTranslations("Knowledge");
    const t = useTranslations("Assistant");
    const errors = useTranslations("Errors");
    const { busy, save } = useAssistantSave();
    const router = useRouter();
    const { register, handleSubmit } = useForm({ resolver: zodResolver(churchAssistantChange), defaultValues: initial });
    return (
        <Card className="max-w-2xl">
            <CardContent>
                <form
                    method="post"
                    onSubmit={handleSubmit(
                        // Only what this form shows: limits and policies have forms of their own.
                        ({ enabled, knowledge, name, greeting, tone, instructions, information, support }) =>
                            save(
                                "/api/v1/churches/" + churchId + "/assistant",
                                version,
                                { enabled, knowledge, name, greeting, tone, instructions, information, support },
                                () => router.refresh(),
                            ),
                        () => toast.error(errors("invalidData")),
                    )}>
                    <fieldset disabled={busy} className="space-y-4">
                        {!instanceEnabled && <p>{errors("codes.AI_DISABLED")}</p>}
                        <label className="flex gap-2">
                            <input type="checkbox" {...register("enabled")} disabled={!instanceEnabled && !initial.enabled} />
                            {t("enabled")}
                        </label>
                        <label className="flex gap-2">
                            <input
                                type="checkbox"
                                {...register("knowledge")}
                                disabled={knowledgeStatus !== "ready" && !initial.knowledge}
                            />
                            {k("enable")}
                        </label>
                        {knowledgeStatus !== "ready" && (
                            <p className="text-muted-foreground text-sm">
                                {errors(knowledgeStatus === "modelRequired" ? "codes.AI_EMBEDDING_REQUIRED" : "codes.AI_VECTOR_REQUIRED")}
                            </p>
                        )}
                        {(["name", "greeting", "tone", "instructions", "information", "support"] as const).map((key) => (
                            <Field key={key}>
                                <FieldLabel htmlFor={key}>{t(key)}</FieldLabel>
                                {key === "instructions" || key === "information" ? (
                                    <Textarea id={key} maxLength={4000} {...register(key)} />
                                ) : (
                                    <Input id={key} required={key === "name"} {...register(key)} />
                                )}
                            </Field>
                        ))}
                    </fieldset>
                    {/* Outside the fieldset, whose disabling would take the focus from it */}
                    <PendingButton type="submit" pending={busy} className="mt-4 hover:bg-primary hover:underline">
                        {t("save")}
                    </PendingButton>
                </form>
            </CardContent>
        </Card>
    );
}

/** A Church's own monthly limits, never above the Instance's caps. */
export function ChurchBudget({
    churchId,
    values,
    instance,
    version,
}: {
    churchId: string;
    values: Partial<Budget>;
    instance: Budget;
    version: string;
}) {
    const { busy, save } = useAssistantSave();
    const router = useRouter();
    return (
        <BudgetForm
            values={values}
            instance={instance}
            busy={busy}
            onSave={({ limits }) =>
                save("/api/v1/churches/" + churchId + "/assistant", version, { budget: limits }, () => router.refresh())
            }
        />
    );
}

/** A Church's own safeguards, lower than the Instance's ceilings. */
export function ChurchSafeguards({
    churchId,
    values,
    instance,
    version,
}: {
    churchId: string;
    values: Partial<Safeguards>;
    instance: Safeguards;
    version: string;
}) {
    const { busy, save } = useAssistantSave();
    const router = useRouter();
    return (
        <SafeguardsForm
            values={values}
            instance={instance}
            busy={busy}
            onSave={(safeguards) => save("/api/v1/churches/" + churchId + "/assistant", version, { safeguards }, () => router.refresh())}
        />
    );
}

/** A Church's shorter retention of assistant messages and summaries. */
export function ChurchRetention({
    churchId,
    values,
    instance,
    version,
}: {
    churchId: string;
    values: Partial<Retention>;
    instance: Retention;
    version: string;
}) {
    const { busy, save } = useAssistantSave();
    const router = useRouter();
    return (
        <RetentionForm
            values={values}
            instance={instance}
            busy={busy}
            onSave={(retention) => save("/api/v1/churches/" + churchId + "/assistant", version, { retention }, () => router.refresh())}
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
    const { busy, save, send } = useAssistantSave();
    const router = useRouter();
    const [confirmation, setConfirmation] = useState<keyof typeof confirmations>();
    // The button that started what is saving: only it shows so
    const [acting, setActing] = useState<"access" | "pause" | "preferences">();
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
            {unverified && (
                <Button
                    variant="outline"
                    className="self-start"
                    onClick={async () => {
                        const result = await authClient.sendVerificationEmail({ email: unverified, callbackURL: "/settings/assistant" });
                        if (result.error) toast.error(errors(isLostRequest(result.error) ? "noConnection" : "internal"));
                        else toast.success(t("sent"));
                    }}>
                    {t("verify")}
                </Button>
            )}
            <AddressDataTable columns={columns} data={links.data} pagination={links.pagination} emptyMessage={t("empty")} />
            {selected && (
                <Dialog
                    open
                    onOpenChange={(open) => {
                        if (!open) {
                            setSelected(undefined);
                            setConfirmation(undefined);
                        }
                    }}>
                    <DialogContent className="max-h-[90dvh] overflow-y-auto">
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
                                        <form
                                            key={selected.updatedAt}
                                            method="post"
                                            className="space-y-3"
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                const preferences = String(new FormData(event.currentTarget).get("preferences")).trim();
                                                if (preferences) change("preferences", { preferences });
                                                else setConfirmation("clear");
                                            }}>
                                            <Field>
                                                <FieldLabel htmlFor="preferences">{t("preferences")}</FieldLabel>
                                                <Textarea
                                                    name="preferences"
                                                    id="preferences"
                                                    disabled={busy}
                                                    maxLength={2000}
                                                    defaultValue={selected.preferences ?? ""}
                                                />
                                            </Field>
                                            <div className="flex flex-wrap gap-2">
                                                <PendingButton
                                                    type="submit"
                                                    pending={busy && acting === "preferences"}
                                                    disabled={busy}
                                                    className="hover:bg-primary hover:underline">
                                                    {t("save")}
                                                </PendingButton>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    disabled={busy}
                                                    onClick={() => setConfirmation("clear")}>
                                                    {t("clear")}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    disabled={busy}
                                                    onClick={() => setConfirmation("clearMemory")}>
                                                    {t("clearMemory")}
                                                </Button>
                                            </div>
                                        </form>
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
                    </DialogContent>
                </Dialog>
            )}
        </>
    );
}
