"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { z } from "zod";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { assistantAccessSchema, churchAssistantChange, type AccessChange, type Identity } from "@/features/assistant/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { authClient } from "@/lib/auth/client";

type Access = z.infer<typeof assistantAccessSchema>;
function useSave() {
    const [busy, start] = useTransition();
    const t = useTranslations("Assistant");
    const errors = useTranslations("Errors");
    const router = useRouter();
    function save(url: string, updatedAt: string, change: AccessChange | Partial<Identity>, done?: (data: unknown) => void) {
        start(async () => {
            try {
                const response = await fetch(url, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", "If-Match": '"' + Date.parse(updatedAt) + '"' },
                    body: JSON.stringify(change),
                });
                const body = await response.json();
                if (!response.ok) {
                    const key = ("codes." + body.error.code) as Parameters<typeof errors.has>[0];
                    toast.error(errors.has(key) ? errors(key) : errors("invalidData"));
                    return;
                }
                done?.(body);
                toast.success(t("saved"));
                router.refresh();
            } catch {
                toast.error(errors("internal"));
            }
        });
    }
    return { busy, save };
}
export function IdentityForm({
    churchId,
    initial,
    version,
    instanceEnabled,
}: {
    churchId: string;
    initial: Identity;
    version: string;
    instanceEnabled: boolean;
}) {
    const t = useTranslations("Assistant");
    const errors = useTranslations("Errors");
    const { busy, save } = useSave();
    const { register, handleSubmit } = useForm({ resolver: zodResolver(churchAssistantChange), defaultValues: initial });
    return (
        <Card className="max-w-2xl">
            <CardContent>
                <form
                    method="post"
                    onSubmit={handleSubmit(
                        (input) => save("/api/v1/churches/" + churchId + "/assistant", version, input),
                        () => toast.error(errors("invalidData")),
                    )}>
                    <fieldset disabled={busy} className="space-y-4">
                        {!instanceEnabled && <p>{errors("codes.AI_DISABLED")}</p>}
                        <label className="flex gap-2">
                            <input type="checkbox" {...register("enabled")} disabled={!instanceEnabled && !initial.enabled} />
                            {t("enabled")}
                        </label>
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
                        <Button type="submit" className="hover:bg-primary hover:underline">
                            {t("save")}
                        </Button>
                    </fieldset>
                </form>
            </CardContent>
        </Card>
    );
}

export function AccessTable({ links, unverified }: { links: Paginated<Access>; unverified?: string }) {
    const t = useTranslations("Assistant");
    const errors = useTranslations("Errors");
    const [selected, setSelected] = useState<Access>();
    const { busy, save } = useSave();
    function change(input: AccessChange) {
        if (selected)
            save("/api/v1/me/assistant/" + selected.id, selected.updatedAt, input, (body) =>
                setSelected(assistantAccessSchema.parse(body)),
            );
    }
    const columns: DataTableColumn<Access>[] = [
        { accessorKey: "churchName", header: () => t("church") },
        { accessorKey: "personName", header: () => t("person") },
        {
            id: "access",
            header: () => t("manage"),
            cell: ({ row }) => (
                <Button variant="outline" onClick={() => setSelected(row.original)}>
                    {row.original.name}
                </Button>
            ),
        },
    ];
    return (
        <>
            <p>{t("guardianHelp")}</p>
            {unverified && (
                <Button
                    variant="outline"
                    className="self-start"
                    onClick={async () => {
                        const result = await authClient.sendVerificationEmail({ email: unverified, callbackURL: "/settings/assistant" });
                        if (result.error) toast.error(errors("internal"));
                        else toast.success(t("sent"));
                    }}>
                    {t("verify")}
                </Button>
            )}
            <DataTable columns={columns} data={links.data} serverPagination={links.pagination} emptyMessage={t("empty")} />
            {selected && (
                <Dialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setSelected(undefined);
                    }}>
                    <DialogContent className="max-h-[90dvh] overflow-y-auto">
                        <DialogHeader>
                            <DialogTitle>{[selected.name, selected.churchName, selected.personName].join(" · ")}</DialogTitle>
                            <DialogDescription>{t("disclosure")}</DialogDescription>
                        </DialogHeader>
                        <fieldset className="space-y-4" disabled={busy}>
                            {selected.support && <p className="break-words">{[t("support"), selected.support].join(" · ")}</p>}
                            <p role="status">{t(selected.eligible ? "active" : "inactive")}</p>
                            {!selected.available && <p>{t("unavailable")}</p>}
                            {selected.minor && !selected.guardian ? (
                                <p>{errors("codes.AI_GUARDIAN")}</p>
                            ) : (
                                <Button
                                    variant="outline"
                                    disabled={!selected.accepted && !selected.available}
                                    onClick={() => change({ accepted: !selected.accepted })}>
                                    {t(
                                        selected.guardian
                                            ? selected.accepted
                                                ? "withdraw"
                                                : "authorize"
                                            : selected.accepted
                                              ? "revoke"
                                              : "accept",
                                    )}
                                </Button>
                            )}
                            {!selected.guardian && (
                                <>
                                    <div>
                                        <Button variant="outline" onClick={() => change({ optOut: !selected.optOut })}>
                                            {t(selected.optOut ? "resume" : "pause")}
                                        </Button>
                                    </div>
                                    {selected.accepted && (
                                        <form
                                            key={selected.updatedAt}
                                            method="post"
                                            className="space-y-3"
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                change({
                                                    preferences:
                                                        String(new FormData(event.currentTarget).get("preferences")).trim() || null,
                                                });
                                            }}>
                                            <Field>
                                                <FieldLabel htmlFor="preferences">{t("preferences")}</FieldLabel>
                                                <Textarea
                                                    name="preferences"
                                                    id="preferences"
                                                    maxLength={2000}
                                                    defaultValue={selected.preferences ?? ""}
                                                />
                                            </Field>
                                            <div className="flex flex-wrap gap-2">
                                                <Button type="submit" className="hover:bg-primary hover:underline">
                                                    {t("save")}
                                                </Button>
                                                <Button type="button" variant="outline" onClick={() => change({ preferences: null })}>
                                                    {t("clear")}
                                                </Button>
                                            </div>
                                        </form>
                                    )}
                                </>
                            )}
                        </fieldset>
                    </DialogContent>
                </Dialog>
            )}
        </>
    );
}
