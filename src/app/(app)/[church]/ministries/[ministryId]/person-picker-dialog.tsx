"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PersonCombobox } from "@/components/person-combobox";
import { Badge } from "@/components/ui/badge";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { UserAvatar } from "@/components/user-avatar";
import {
    type NameMinistryLeaderFormValues,
    type NameMinistryLeaderInput,
    addMinistryPersonSchema,
    nameMinistryLeaderSchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import {
    type PersonCandidate,
    addMinistryPersonAction,
    nameMinistryLeaderAction,
    searchLeaderCandidatesAction,
    searchPeopleCandidatesAction,
} from "../actions";

/** What the picker picks for: a leader of the Ministry, or someone to serve in it. */
type PickerKind = "leader" | "person";

/** Each kind's texts (in `Ministries`): the dialog is the same. */
const TEXTS = {
    leader: {
        trigger: "nameLeader",
        title: "nameLeaderTitle",
        description: "nameLeaderDescription",
        empty: "noCandidates",
        confirm: "nameLeaderConfirm",
        submitting: "namingLeader",
        done: "leaderNamed",
    },
    person: {
        trigger: "addPerson",
        title: "addPersonTitle",
        description: "addPersonDescription",
        empty: "noPeopleCandidates",
        confirm: "addPersonConfirm",
        submitting: "addingPerson",
        done: "personAdded",
    },
} as const;

type PersonPickerDialogProps = { kind: PickerKind; churchId: string; ministryId: string; ministryName: string };

/**
 * "Name leader" and "Add person": the design system's PersonPicker over the Ministry's candidates, found by name (only
 * names and photos travel to the browser).
 */
export function PersonPickerDialog({ kind, churchId, ministryId, ministryName }: PersonPickerDialogProps) {
    const t = useTranslations("Ministries");
    const tPeople = useTranslations("People");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const text = TEXTS[kind];
    const inputId = useId();
    const [open, setOpen] = useState(false);
    // The person chosen, to show their name in the field (the form holds only their id)
    const [chosen, setChosen] = useState<PersonCandidate | null>(null);
    // Both kinds send `{ personId }`; only the message of an empty choice differs
    const schema = useMemo(
        () => (kind === "leader" ? nameMinistryLeaderSchema : addMinistryPersonSchema)(tValidation),
        [kind, tValidation],
    );
    const form = useForm<NameMinistryLeaderFormValues, unknown, NameMinistryLeaderInput>({
        resolver: zodResolver(schema),
        defaultValues: { personId: "" },
    });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) {
            setChosen(null);
            form.reset({ personId: "" });
        }
    }

    async function onSubmit(values: NameMinistryLeaderInput) {
        const result = await call(kind === "leader" ? nameMinistryLeaderAction : addMinistryPersonAction, churchId, ministryId, values);
        if (!result.ok)
            return applyRefusal(form, result, {
                LEADER_CANDIDATE_NOT_FOUND: "personId",
                MINISTRY_PERSON_CANDIDATE_NOT_FOUND: "personId",
                PERSON_WITHOUT_LOGIN: "personId",
            });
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
                                <PersonCombobox
                                    id={inputId}
                                    ref={field.ref}
                                    placeholder={t("leaderSearchPlaceholder")}
                                    aria-invalid={fieldState.invalid}
                                    onBlur={field.onBlur}
                                    search={(name) =>
                                        call(
                                            kind === "leader" ? searchLeaderCandidatesAction : searchPeopleCandidatesAction,
                                            churchId,
                                            ministryId,
                                            name,
                                        )
                                    }
                                    value={chosen}
                                    onChoose={(person) => {
                                        setChosen(person);
                                        field.onChange(person?.id ?? "");
                                    }}
                                    emptyMessage={t(text.empty)}>
                                    {(person) => (
                                        <>
                                            <UserAvatar user={{ name: person.name, image: person.photo }} className="size-6" />
                                            <span className="min-w-0 flex-1 break-words">{person.name}</span>
                                            {person.minor && <Badge variant="secondary">{tPeople("minor")}</Badge>}
                                        </>
                                    )}
                                </PersonCombobox>
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </Field>
                        )}
                    />
                    <ActionFailure failure={failureOf(form)} />
                    <DialogFooter>
                        <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t(text.submitting)}>
                            {t(text.confirm)}
                        </PendingButton>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
