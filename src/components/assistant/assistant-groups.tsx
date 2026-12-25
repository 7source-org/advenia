"use client";
import { type FormEvent, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { useApiRequest } from "@/hooks/use-api-request";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { RowVerb } from "@/components/row-verb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
    const request = useApiRequest();
    const router = useRouter();
    const [busy, start] = useTransition();
    const [found, setFound] = useState<ProviderGroup[] | null>(null);
    /** The group whose restrictions are open, by id: the page may bring a newer version of it */
    const [editing, setEditing] = useState<string | null>(null);
    const url = `/api/v1/churches/${churchId}/assistant/`;

    /** Calls the API; refreshes the page after a change, and reports a refusal in a toast. */
    function call(path: string, init: { method: string; version?: string; body?: object }, done?: (body: unknown) => void) {
        start(async () => {
            const result = await request<unknown>(url + path, { ...init, headers: { "Idempotency-Key": crypto.randomUUID() } });
            if (!result.ok) return toastFailure(result);
            done?.(result.data);
            if (init.method !== "GET") {
                toast.success(t("saved"));
                router.refresh();
            }
        });
    }
    const change = (group: RegisteredGroup, body: object) =>
        call(`groups/${group.id}`, {
            method: "PATCH",
            version: group.updatedAt,
            body,
        });
    const edited = groups.find(({ id }) => id === editing);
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
                                    <p className="font-medium wrap-anywhere">{group.name}</p>
                                    <p className="truncate font-mono text-xs text-muted-foreground">{group.providerId}</p>
                                    <p className="text-xs text-muted-foreground">
                                        {t("restrictions", { ministries: group.ministryIds.length, operations: group.operations.length })}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge variant={group.enabled ? "default" : "outline"}>
                                        {t(group.enabled ? "enabled" : "disabled")}
                                    </Badge>
                                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEditing(group.id)}>
                                        <RowVerb of={group.name}>{t("edit")}</RowVerb>
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => change(group, { enabled: !group.enabled })}>
                                        <RowVerb of={group.name}>{t(group.enabled ? "disable" : "enable")}</RowVerb>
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
                                                <p className="font-medium wrap-anywhere">{group.name || group.providerId}</p>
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
                                                        call("groups", { method: "POST", body: { providerId: group.providerId } }, () =>
                                                            setFound((list) =>
                                                                (list ?? []).map((g) =>
                                                                    g.providerId === group.providerId ? { ...g, groupId: "registered" } : g,
                                                                ),
                                                            ),
                                                        )
                                                    }>
                                                    <RowVerb of={group.name || group.providerId}>{t("register")}</RowVerb>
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
                {edited && (
                    <FormDialog
                        open
                        onOpenChange={(open) => !open && setEditing(null)}
                        className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
                        <Restrictions url={`${url}groups/${edited.id}`} group={edited} ministries={ministries} />
                    </FormDialog>
                )}
            </CardContent>
        </Card>
    );
}

const same = (one: string[], other: string[]) => one.length === other.length && one.every((item) => other.includes(item));

function Restrictions({
    url,
    group: current,
    ministries,
}: {
    url: string;
    group: RegisteredGroup;
    ministries: { id: string; name: string }[];
}) {
    const t = useTranslations("AssistantGroups");
    const policies = useTranslations("AssistantPolicies");
    const id = useId();
    const request = useApiRequest();
    const router = useRouter();
    // As it was when the dialog opened: a version read meanwhile does not go under the choices in silence
    const [group] = useState(current);
    const [ministryIds, setMinistryIds] = useState(group.ministryIds);
    const [chosen, setChosen] = useState(group.operations);
    const [saving, start] = useTransition();
    const [failure, setFailure] = useState<{ error?: string; code?: string }>();
    const dirty = !same(ministryIds, group.ministryIds) || !same(chosen, group.operations);
    const { close } = useDialogForm({ dirty, saving });
    const toggle = <T,>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((item) => item !== value));

    function submit(event: FormEvent) {
        event.preventDefault();
        setFailure(undefined);
        start(async () => {
            const result = await request(url, {
                method: "PATCH",
                version: group.updatedAt,
                body: { ministryIds, operations: chosen },
                headers: { "Idempotency-Key": crypto.randomUUID() },
            });
            if (!result.ok) return setFailure(result);
            toast.success(t("saved"));
            close();
            router.refresh();
        });
    }

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("restrictTitle", { name: group.name })}</DialogTitle>
                <DialogDescription>{t("restrictDescription")}</DialogDescription>
            </DialogHeader>
            <form method="post" className="flex flex-col gap-5" onSubmit={submit}>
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
                <FormDialogFooter submitLabel={t("save")} failure={failure} />
            </form>
        </>
    );
}
