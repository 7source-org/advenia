"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addMinistryPersonAction, removeMinistryPersonAction } from "../ministries/actions";
import { MinistryChip } from "../ministries/ministry-appearance";
import type { MinistryOption } from "./person-form-dialog";
import type { PersonView } from "./person-view";

/** A Person's Ministries as chips in their colours, "(leader)" where they lead: in the list and on the dialog. */
export function PersonMinistryChips({ person }: { person: PersonView }) {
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
    const [adding, setAdding] = useState(false);
    const manages = new Set(manageable.map(({ id }) => id));
    const serving = new Set(person.ministries.filter((ministry) => ministry.serving).map(({ id }) => id));
    const addable = person.active ? manageable.filter(({ id }) => !serving.has(id)) : [];

    async function add(ministryId: string) {
        setAdding(true);
        const result = await addMinistryPersonAction(churchId, ministryId, { personId: person.id });
        setAdding(false);
        const name = manageable.find(({ id }) => id === ministryId)?.name ?? "";
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("addedToMinistry", { name: person.name, ministry: name }));
    }

    async function remove(ministry: { id: string; name: string }) {
        const result = await removeMinistryPersonAction(churchId, ministry.id, person.id);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("removedFromMinistry", { name: person.name, ministry: ministry.name }));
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
                                            onClick={() => remove(ministry)}
                                            aria-label={t("removeFromMinistry", { name: person.name, ministry: ministry.name })}
                                            className="-mr-1 rounded-full p-0.5 outline-none hover:bg-background/40 focus-visible:ring-2 focus-visible:ring-ring">
                                            <XIcon className="size-3" aria-hidden />
                                        </button>
                                    )
                                }
                            />
                        </li>
                    ))}
                </ul>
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
