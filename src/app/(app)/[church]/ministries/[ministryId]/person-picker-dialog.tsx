"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { UserAvatar } from "@/components/user-avatar";
import {
    type MinistryLeader,
    type NameMinistryLeaderFormValues,
    type NameMinistryLeaderInput,
    addMinistryPersonSchema,
    nameMinistryLeaderSchema,
} from "@/features/ministries/schemas";
import { addMinistryPersonAction, nameMinistryLeaderAction, searchLeaderCandidatesAction, searchPeopleCandidatesAction } from "../actions";

/** What the picker picks for: a leader of the Ministry, or someone to serve in it. */
type PickerKind = "leader" | "person";

/** Each kind's texts (in `Ministries`) and actions: the dialog is the same. */
const KINDS = {
    leader: {
        search: searchLeaderCandidatesAction,
        submit: nameMinistryLeaderAction,
        text: {
            trigger: "nameLeader",
            title: "nameLeaderTitle",
            description: "nameLeaderDescription",
            empty: "noCandidates",
            confirm: "nameLeaderConfirm",
            submitting: "namingLeader",
            done: "leaderNamed",
        },
    },
    person: {
        search: searchPeopleCandidatesAction,
        submit: addMinistryPersonAction,
        text: {
            trigger: "addPerson",
            title: "addPersonTitle",
            description: "addPersonDescription",
            empty: "noPeopleCandidates",
            confirm: "addPersonConfirm",
            submitting: "addingPerson",
            done: "personAdded",
        },
    },
} as const;

type PersonPickerDialogProps = { kind: PickerKind; churchId: string; ministryId: string; ministryName: string };

/** Typing pauses this long before searching, so each keystroke isn't a request */
const SEARCH_DELAY_MS = 250;

/**
 * "Name leader" and "Add person": the design system's PersonPicker over the Ministry's candidates, found by name (only
 * names and photos travel to the browser).
 */
export function PersonPickerDialog({ kind, churchId, ministryId, ministryName }: PersonPickerDialogProps) {
    const t = useTranslations("Ministries");
    const tPeople = useTranslations("People");
    const tValidation = useTranslations("Validation");
    const { search, submit, text } = KINDS[kind];
    const inputId = useId();
    const [open, setOpen] = useState(false);
    const [candidates, setCandidates] = useState<MinistryLeader[]>([]);
    const [searching, setSearching] = useState(false);
    // The person chosen, to show their name in the field (the form holds only their id)
    const [chosen, setChosen] = useState<MinistryLeader | null>(null);
    // Both kinds send `{ personId }`; only the message of an empty choice differs
    const schema = useMemo(
        () => (kind === "leader" ? nameMinistryLeaderSchema : addMinistryPersonSchema)(tValidation),
        [kind, tValidation],
    );
    const form = useForm<NameMinistryLeaderFormValues, unknown, NameMinistryLeaderInput>({
        resolver: zodResolver(schema),
        defaultValues: { personId: "" },
    });
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    // Only the latest search's answer is shown (an earlier one may arrive after it)
    const latest = useRef(0);

    function searchCandidates(value: string) {
        clearTimeout(timer.current);
        const request = ++latest.current;
        setSearching(true);
        timer.current = setTimeout(async () => {
            const result = await search(churchId, ministryId, value);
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
        const result = await submit(churchId, ministryId, values);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t(text.done, { name: chosen?.name ?? "", ministry: ministryName }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button variant={kind === "leader" ? "default" : "outline"} />}>
                <UserPlusIcon /> {t(text.trigger)}
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
                <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t(text.title, { ministry: ministryName })}</DialogTitle>
                        <DialogDescription>{t(text.description)}</DialogDescription>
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
                                        <ComboboxEmpty>{searching ? t("searchingPeople") : t(text.empty)}</ComboboxEmpty>
                                        <ComboboxList>
                                            {(person: MinistryLeader) => (
                                                <ComboboxItem key={person.personId} value={person}>
                                                    <UserAvatar user={{ name: person.name, image: person.photo }} className="size-6" />
                                                    <span className="min-w-0 flex-1 break-words">{person.name}</span>
                                                    {person.minor && <Badge variant="secondary">{tPeople("minor")}</Badge>}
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
                            {form.formState.isSubmitting ? t(text.submitting) : t(text.confirm)}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
