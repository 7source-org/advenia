"use client";

import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { UserAvatar } from "@/components/user-avatar";
import type { MinistryLeader } from "@/features/ministries/schemas";
import { nameMinistryLeaderAction, searchLeaderCandidatesAction } from "../actions";

type NameLeaderDialogProps = { churchId: string; ministryId: string; ministryName: string };

/** Typing pauses this long before searching, so each keystroke isn't a request */
const SEARCH_DELAY_MS = 250;

/**
 * "Name leader": the design system's PersonPicker over the Church's active Links not leading the Ministry yet, found by
 * name (only names and photos travel to the browser).
 */
export function NameLeaderDialog({ churchId, ministryId, ministryName }: NameLeaderDialogProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const inputId = useId();
    const [open, setOpen] = useState(false);
    const [candidates, setCandidates] = useState<MinistryLeader[]>([]);
    const [searching, setSearching] = useState(false);
    const [chosen, setChosen] = useState<MinistryLeader | null>(null);
    const [missing, setMissing] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    // Only the latest search's answer is shown (an earlier one may arrive after it)
    const latest = useRef(0);

    function searchCandidates(search: string) {
        clearTimeout(timer.current);
        const request = ++latest.current;
        setSearching(true);
        timer.current = setTimeout(async () => {
            const result = await searchLeaderCandidatesAction(churchId, ministryId, search);
            if (request !== latest.current) return;
            setSearching(false);
            if (result.ok) setCandidates(result.data);
            else toast.error(result.error);
        }, SEARCH_DELAY_MS);
    }

    useEffect(() => () => clearTimeout(timer.current), []);

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) {
            setChosen(null);
            setMissing(false);
            searchCandidates("");
        }
    }

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        if (!chosen) return setMissing(true);
        setSubmitting(true);
        const result = await nameMinistryLeaderAction(churchId, ministryId, { userId: chosen.id });
        setSubmitting(false);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("leaderNamed", { name: chosen.name, ministry: ministryName }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button />}>
                <UserPlusIcon /> {t("nameLeader")}
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
                <form onSubmit={submit} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("nameLeaderTitle", { ministry: ministryName })}</DialogTitle>
                        <DialogDescription>{t("nameLeaderDescription")}</DialogDescription>
                    </DialogHeader>
                    <Field data-invalid={missing || undefined}>
                        <FieldLabel htmlFor={inputId}>{t("leaderPerson")}</FieldLabel>
                        <Combobox<MinistryLeader>
                            items={candidates}
                            filter={null}
                            value={chosen}
                            onValueChange={(value) => {
                                setChosen(value ?? null);
                                if (value) setMissing(false);
                            }}
                            onInputValueChange={searchCandidates}
                            itemToStringLabel={(person) => person.name}
                            isItemEqualToValue={(a, b) => a.id === b.id}>
                            <ComboboxInput id={inputId} placeholder={t("leaderSearchPlaceholder")} aria-invalid={missing || undefined} />
                            <ComboboxContent>
                                <ComboboxEmpty>{searching ? t("searchingPeople") : t("noCandidates")}</ComboboxEmpty>
                                <ComboboxList>
                                    {(person: MinistryLeader) => (
                                        <ComboboxItem key={person.id} value={person}>
                                            <UserAvatar user={person} className="size-6" />
                                            {person.name}
                                        </ComboboxItem>
                                    )}
                                </ComboboxList>
                            </ComboboxContent>
                        </Combobox>
                        {missing && <FieldError>{tValidation("ministryLeaderRequired")}</FieldError>}
                    </Field>
                    <DialogFooter>
                        <Button type="submit" disabled={submitting}>
                            {submitting ? t("namingLeader") : t("nameLeaderConfirm")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
