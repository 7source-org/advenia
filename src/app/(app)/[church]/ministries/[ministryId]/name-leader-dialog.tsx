"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { UserAvatar } from "@/components/user-avatar";
import {
    type MinistryLeader,
    type NameMinistryLeaderFormValues,
    type NameMinistryLeaderInput,
    nameMinistryLeaderSchema,
} from "@/features/ministries/schemas";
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
    // The person chosen, to show their name in the field (the form holds only their id)
    const [chosen, setChosen] = useState<MinistryLeader | null>(null);
    const schema = useMemo(() => nameMinistryLeaderSchema(tValidation), [tValidation]);
    const form = useForm<NameMinistryLeaderFormValues, unknown, NameMinistryLeaderInput>({
        resolver: zodResolver(schema),
        defaultValues: { personId: "" },
    });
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
            form.reset({ personId: "" });
            searchCandidates("");
        }
    }

    async function onSubmit(values: NameMinistryLeaderInput) {
        const result = await nameMinistryLeaderAction(churchId, ministryId, values);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("leaderNamed", { name: chosen?.name ?? "", ministry: ministryName }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button />}>
                <UserPlusIcon /> {t("nameLeader")}
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
                <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("nameLeaderTitle", { ministry: ministryName })}</DialogTitle>
                        <DialogDescription>{t("nameLeaderDescription")}</DialogDescription>
                    </DialogHeader>
                    <Controller
                        name="personId"
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor={inputId}>{t("leaderPerson")}</FieldLabel>
                                <Combobox<MinistryLeader>
                                    items={candidates}
                                    filter={null}
                                    value={chosen}
                                    onValueChange={(value) => {
                                        setChosen(value ?? null);
                                        field.onChange(value?.personId ?? "");
                                    }}
                                    onInputValueChange={searchCandidates}
                                    itemToStringLabel={(person) => person.name}
                                    isItemEqualToValue={(a, b) => a.personId === b.personId}>
                                    <ComboboxInput
                                        id={inputId}
                                        placeholder={t("leaderSearchPlaceholder")}
                                        aria-invalid={fieldState.invalid}
                                        onBlur={field.onBlur}
                                    />
                                    <ComboboxContent>
                                        <ComboboxEmpty>{searching ? t("searchingPeople") : t("noCandidates")}</ComboboxEmpty>
                                        <ComboboxList>
                                            {(person: MinistryLeader) => (
                                                <ComboboxItem key={person.personId} value={person}>
                                                    <UserAvatar user={{ name: person.name, image: person.photo }} className="size-6" />
                                                    {person.name}
                                                </ComboboxItem>
                                            )}
                                        </ComboboxList>
                                    </ComboboxContent>
                                </Combobox>
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </Field>
                        )}
                    />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {form.formState.isSubmitting ? t("namingLeader") : t("nameLeaderConfirm")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
