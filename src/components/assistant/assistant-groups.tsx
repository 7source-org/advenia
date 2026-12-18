"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { operationGroups, operationNames, operations, type OperationName } from "@/features/assistant/operations";

export type RegisteredGroup = {
    id: string;
    providerId: string;
    name: string;
    enabled: boolean;
    ministryIds: string[];
    operations: OperationName[];
    updatedAt: string;
};
type ProviderGroup = { providerId: string; name: string; size: number | null; groupId: string | null };

/**
 * The WhatsApp groups where the Church's assistant answers: found among the groups of the Church's connected number,
 * registered by their identifier, enabled or disabled, and narrowed to some Ministries and operations.
 */
export function AssistantGroups({
    churchId,
    available,
    groups,
    ministries,
}: {
    churchId: string;
    available: boolean;
    groups: RegisteredGroup[];
    ministries: { id: string; name: string }[];
}) {
    const t = useTranslations("AssistantGroups");
    const errors = useTranslations("Errors");
    const router = useRouter();
    const id = useId();
    const [busy, start] = useTransition();
    const [found, setFound] = useState<ProviderGroup[] | null>(null);
    const [editing, setEditing] = useState<RegisteredGroup | null>(null);
    const url = `/api/v1/churches/${churchId}/assistant/`;

    /** Calls the API; refreshes the page after a change, and reports a refusal in a toast. */
    function call(path: string, init: RequestInit, done?: (body: unknown) => void) {
        start(async () => {
            try {
                const response = await fetch(url + path, {
                    ...init,
                    headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), ...init.headers },
                });
                const body = await response.json();
                if (!response.ok) {
                    const key = ("codes." + body.error?.code) as Parameters<typeof errors.has>[0];
                    toast.error(errors.has(key) ? errors(key) : errors("invalidData"));
                    return;
                }
                done?.(body);
                if (init.method !== "GET") {
                    toast.success(t("saved"));
                    router.refresh();
                }
            } catch {
                toast.error(errors("internal"));
            }
        });
    }
    const change = (group: RegisteredGroup, body: object) =>
        call(`groups/${group.id}`, {
            method: "PATCH",
            headers: { "If-Match": '"' + Date.parse(group.updatedAt) + '"' },
            body: JSON.stringify(body),
        });
    const find = () => call("provider-groups", { method: "GET" }, (body) => setFound((body as { data: ProviderGroup[] }).data));

    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                {!available && <p className="text-sm text-muted-foreground">{t("unavailable")}</p>}
                {groups.length ? (
                    <ul className="flex flex-col divide-y rounded-md border" aria-label={t("registered")}>
                        {groups.map((group) => (
                            <li key={group.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                                <div className="min-w-0">
                                    <p className="font-medium">{group.name}</p>
                                    <p className="truncate font-mono text-xs text-muted-foreground">{group.providerId}</p>
                                    <p className="text-xs text-muted-foreground">
                                        {t("restrictions", { ministries: group.ministryIds.length, operations: group.operations.length })}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge variant={group.enabled ? "default" : "outline"}>
                                        {t(group.enabled ? "enabled" : "disabled")}
                                    </Badge>
                                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEditing(group)}>
                                        {t("edit", { name: group.name })}
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => change(group, { enabled: !group.enabled })}>
                                        {t(group.enabled ? "disable" : "enable", { name: group.name })}
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm">{t("none")}</p>
                )}
                {available && (
                    <div className="flex flex-col gap-2">
                        <div>
                            <Button type="button" variant="outline" disabled={busy} onClick={find} aria-busy={busy}>
                                {t("find")}
                            </Button>
                        </div>
                        {found &&
                            (found.length ? (
                                <ul className="flex flex-col divide-y rounded-md border" aria-label={t("found")}>
                                    {found.map((group) => (
                                        <li key={group.providerId} className="flex flex-wrap items-center justify-between gap-2 p-3">
                                            <div className="min-w-0">
                                                <p className="font-medium">{group.name || group.providerId}</p>
                                                <p className="truncate font-mono text-xs text-muted-foreground">
                                                    {group.size === null ? group.providerId : t("size", { count: group.size })}
                                                </p>
                                            </div>
                                            {group.groupId ? (
                                                <Badge variant="outline">{t("isRegistered")}</Badge>
                                            ) : (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        call(
                                                            "groups",
                                                            { method: "POST", body: JSON.stringify({ providerId: group.providerId }) },
                                                            () =>
                                                                setFound((list) =>
                                                                    (list ?? []).map((g) =>
                                                                        g.providerId === group.providerId
                                                                            ? { ...g, groupId: "registered" }
                                                                            : g,
                                                                    ),
                                                                ),
                                                        )
                                                    }>
                                                    {t("register", { name: group.name || group.providerId })}
                                                </Button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm">{t("noneFound")}</p>
                            ))}
                    </div>
                )}
                {editing && (
                    <Restrictions
                        key={editing.id}
                        id={id}
                        group={editing}
                        ministries={ministries}
                        busy={busy}
                        onClose={() => setEditing(null)}
                        onSave={(body) => {
                            change(editing, body);
                            setEditing(null);
                        }}
                    />
                )}
            </CardContent>
        </Card>
    );
}

function Restrictions({
    id,
    group,
    ministries,
    busy,
    onClose,
    onSave,
}: {
    id: string;
    group: RegisteredGroup;
    ministries: { id: string; name: string }[];
    busy: boolean;
    onClose: () => void;
    onSave: (body: { ministryIds: string[]; operations: OperationName[] }) => void;
}) {
    const t = useTranslations("AssistantGroups");
    const policies = useTranslations("AssistantPolicies");
    const [ministryIds, setMinistryIds] = useState(group.ministryIds);
    const [chosen, setChosen] = useState(group.operations);
    const toggle = <T,>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((item) => item !== value));
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>{t("restrictTitle", { name: group.name })}</DialogTitle>
                    <DialogDescription>{t("restrictDescription")}</DialogDescription>
                </DialogHeader>
                <form
                    method="post"
                    className="flex flex-col gap-5"
                    onSubmit={(event) => {
                        event.preventDefault();
                        onSave({ ministryIds, operations: chosen });
                    }}>
                    <fieldset className="flex flex-col gap-2">
                        <legend className="mb-1 text-sm font-semibold">{t("ministries")}</legend>
                        <p className="text-xs text-muted-foreground">{t("allWhenEmpty")}</p>
                        {ministries.map((ministry) => (
                            <Field key={ministry.id} orientation="horizontal" className="min-h-6">
                                <Checkbox
                                    id={`${id}-m-${ministry.id}`}
                                    aria-labelledby={`${id}-m-${ministry.id}-label`}
                                    checked={ministryIds.includes(ministry.id)}
                                    onCheckedChange={(on) => setMinistryIds((list) => toggle(list, ministry.id, on))}
                                />
                                <FieldLabel id={`${id}-m-${ministry.id}-label`} htmlFor={`${id}-m-${ministry.id}`} className="font-normal">
                                    {ministry.name}
                                </FieldLabel>
                            </Field>
                        ))}
                    </fieldset>
                    <fieldset className="flex flex-col gap-3">
                        <legend className="mb-1 text-sm font-semibold">{t("operations")}</legend>
                        <p className="text-xs text-muted-foreground">{t("allWhenEmpty")}</p>
                        {operationGroups.map((kind) => (
                            <div key={kind} className="flex flex-col gap-2">
                                <p className="text-sm font-medium">{policies(`groups.${kind}`)}</p>
                                {operationNames
                                    .filter((name) => operations[name].group === kind)
                                    .map((name) => (
                                        <Field key={name} orientation="horizontal" className="min-h-6">
                                            <Checkbox
                                                id={`${id}-o-${name}`}
                                                aria-labelledby={`${id}-o-${name}-label`}
                                                checked={chosen.includes(name)}
                                                onCheckedChange={(on) => setChosen((list) => toggle(list, name, on))}
                                            />
                                            <FieldLabel id={`${id}-o-${name}-label`} htmlFor={`${id}-o-${name}`} className="font-normal">
                                                {policies(`operations.${name}`)}
                                            </FieldLabel>
                                        </Field>
                                    ))}
                            </div>
                        ))}
                    </fieldset>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            {t("cancel")}
                        </Button>
                        <Button type="submit" disabled={busy}>
                            {t("save")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
