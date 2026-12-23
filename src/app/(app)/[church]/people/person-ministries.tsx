"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useServerAction } from "@/hooks/use-server-action";
import { addMinistryPersonAction, removeMinistryPersonAction } from "../ministries/actions";
import { MinistryChip } from "../ministries/ministry-appearance";
import type { MinistryOption } from "./person-form-dialog";
import type { PersonRow, PersonView } from "./person-view";

/** A Person's Ministries as chips in their colours, "(leader)" where they lead: in the list and on the dialog. */
export function PersonMinistryChips({ person }: { person: Pick<PersonRow, "ministries"> }) {
    const t = useTranslations("People");
    if (person.ministries.length === 0) return <span className="text-muted-foreground">{t("nothing")}</span>;
    return (
        <span className="flex flex-wrap gap-1">
            {person.ministries.map((ministry) => (
                <MinistryChip
                    key={ministry.id}
                    name={ministry.name}
                    color={ministry.color}
                    suffix={ministry.leader ? t("leaderSuffix") : undefined}
                />
            ))}
        </span>
    );
}

type MinistriesTabProps = {
    churchId: string;
    person: PersonView;
    /** The Ministries the viewer adds people to and removes them from */
    manageable: MinistryOption[];
};

/**
 * The Ministries tab: the Ministries the Person serves in or leads, with remove where the viewer manages who serves in
 * it, and "+ Ministry" to add them to another (an active Person only). Leadership is changed on the Ministry's page.
 */
export function MinistriesTab({ churchId, person, manageable }: MinistriesTabProps) {
    const t = useTranslations("People");
    const tMinistries = useTranslations("Ministries");
    const call = useServerAction();
    const [adding, setAdding] = useState(false);
    const confirm = useConfirmDialog();
    // Kept while the dialog closes: by then the Ministry has left the Person's list
    const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
    const manages = new Set(manageable.map(({ id }) => id));
    const serving = new Set(person.ministries.filter((ministry) => ministry.serving).map(({ id }) => id));
    const addable = person.active ? manageable.filter(({ id }) => !serving.has(id)) : [];

    async function add(ministryId: string) {
        setAdding(true);
        const result = await call(addMinistryPersonAction, churchId, ministryId, { personId: person.id });
        setAdding(false);
        const name = manageable.find(({ id }) => id === ministryId)?.name ?? "";
        if (!result.ok) return void toastFailure(result);
        toast.success(t("addedToMinistry", { name: person.name, ministry: name }));
    }

    async function remove(ministry: { id: string; name: string }) {
        const result = await call(removeMinistryPersonAction, churchId, ministry.id, person.id);
        if (!result.ok) return result;
        toast.success(t("removedFromMinistry", { name: person.name, ministry: ministry.name }));
        return result;
    }

    return (
        <div className="flex flex-col gap-4">
            {person.ministries.length === 0 ? (
                <p className="text-muted-foreground">{t("noMinistry")}</p>
            ) : (
                <ul className="flex flex-wrap gap-1.5" aria-label={t("personMinistries", { name: person.name })}>
                    {person.ministries.map((ministry) => (
                        <li key={ministry.id}>
                            <MinistryChip
                                name={ministry.name}
                                color={ministry.color}
                                suffix={ministry.leader ? t("leaderSuffix") : undefined}
                                action={
                                    ministry.serving &&
                                    manages.has(ministry.id) && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setRemoving(ministry);
                                                confirm.show();
                                            }}
                                            aria-label={t("removeFromMinistry", { name: person.name, ministry: ministry.name })}
                                            className="-my-0.5 -mr-1.5 grid size-6 place-items-center rounded-full outline-none hover:bg-background/40 focus-visible:ring-2 focus-visible:ring-ring">
                                            <XIcon className="size-3" aria-hidden />
                                        </button>
                                    )
                                }
                            />
                        </li>
                    ))}
                </ul>
            )}
            {removing && (
                <ConfirmDialog
                    open={confirm.open}
                    onOpenChange={confirm.onOpenChange}
                    title={tMinistries("removePersonTitle", { name: person.name, ministry: removing.name })}
                    description={tMinistries("removePersonDescription")}
                    confirmLabel={tMinistries("removePersonConfirm")}
                    destructive
                    onConfirm={() => remove(removing)}
                />
            )}
            {addable.length > 0 && (
                <Select
                    items={Object.fromEntries(addable.map(({ id, name }) => [id, name]))}
                    value={null}
                    disabled={adding}
                    onValueChange={(value) => value && add(String(value))}>
                    <SelectTrigger size="sm" className="self-start" aria-label={t("addToMinistry")}>
                        <PlusIcon /> <SelectValue placeholder={t("addToMinistry")} />
                    </SelectTrigger>
                    <SelectContent>
                        {addable.map((ministry) => (
                            <SelectItem key={ministry.id} value={ministry.id}>
                                {ministry.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            {!person.active && manageable.length > 0 && <p className="text-sm text-muted-foreground">{t("inactiveNoMinistry")}</p>}
        </div>
    );
}
