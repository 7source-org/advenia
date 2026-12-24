"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { FieldGroup } from "@/components/ui/field";
import { type PersonChurchFormValues, editLoginPersonFormSchema, toUpdateLoginPersonInput } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { updatePersonAction } from "./actions";
import type { EditLoginPersonFormProps } from "./person-form-dialog";
import { ChurchOfficeField, GuardianFields, GuestFields, NotesField, churchValuesOf } from "./person-form-fields";
import { usePersonForm } from "./use-person-form";

/** Edits a Person with a login: only what the Church keeps about them. Name and contacts are their own. */
export function EditLoginPersonForm({ churchId, country, canWriteNotes, person }: EditLoginPersonFormProps) {
    const t = useTranslations("People");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => editLoginPersonFormSchema(tValidation), [tValidation]);
    const form = useForm<PersonChurchFormValues>({ resolver: zodResolver(schema), defaultValues: churchValuesOf(person, country) });
    const { submit } = usePersonForm(form, {
        send: (values) =>
            call(updatePersonAction, churchId, person.id, toUpdateLoginPersonInput(values, { canWriteNotes }), person.updatedAt),
        onSaved: ({ name }) => toast.success(t("saved", { name })),
    });

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={submit} noValidate className="grid gap-4">
                <FieldGroup>
                    <GuardianFields country={country} />
                    <GuestFields />
                    <ChurchOfficeField />
                    {canWriteNotes && <NotesField />}
                </FieldGroup>
                <FormDialogFooter submitLabel={t("save")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
