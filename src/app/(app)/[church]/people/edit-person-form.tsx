"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { FieldGroup } from "@/components/ui/field";
import { type EditPersonFormValues, editPersonFormSchema, toUpdatePersonInput } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { formatPhone } from "@/lib/phone";
import { updatePersonAction } from "./actions";
import type { EditPersonFormProps } from "./person-form-dialog";
import {
    ChurchOfficeField,
    GuardianFields,
    GuestFields,
    IdentityFields,
    InvitationNotice,
    NotesField,
    RemindersField,
    churchValuesOf,
} from "./person-form-fields";
import { usePersonForm } from "./use-person-form";

/** Edits a Person without a login: everything about them, as they were when the dialog opened. */
export function EditPersonForm({ churchId, country, peoplePath, canWriteNotes, person }: EditPersonFormProps) {
    const t = useTranslations("People");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => editPersonFormSchema(tValidation), [tValidation]);
    const form = useForm<EditPersonFormValues>({
        resolver: zodResolver(schema),
        defaultValues: {
            ...churchValuesOf(person, country),
            photo: { kind: "keep" },
            name: person.name,
            phone: person.phone ? formatPhone(person.phone, country) : "",
            email: person.email ?? "",
            birthDate: person.birthDate ?? "",
            language: person.language ?? "",
            receiveReminders: person.receiveReminders ?? true,
        },
    });
    const { submit, conflict } = usePersonForm(form, {
        send: (values, confirmDuplicate) =>
            call(
                updatePersonAction,
                churchId,
                person.id,
                toUpdatePersonInput(values, { canWriteNotes, confirmDuplicate }),
                person.updatedAt,
            ),
        onSaved: ({ name }) => toast.success(t("saved", { name })),
    });

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={submit} noValidate className="grid gap-4">
                <FieldGroup>
                    <IdentityFields
                        country={country}
                        peoplePath={peoplePath}
                        photo={person.photo}
                        conflict={conflict}
                        saveAnywayLabel={t("saveAnyway")}
                    />
                    <RemindersField />
                    <GuardianFields country={country} />
                    <GuestFields />
                    <ChurchOfficeField />
                    {canWriteNotes && <NotesField />}
                    <InvitationNotice person={person} />
                </FieldGroup>
                <FormDialogFooter submitLabel={t("save")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
