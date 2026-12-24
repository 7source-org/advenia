"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { FieldGroup } from "@/components/ui/field";
import { type RegisterPersonFormValues, registerPersonFormSchema, toRegisterPersonInput } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { registerPersonAction } from "./actions";
import type { RegisterPersonFormProps } from "./person-form-dialog";
import {
    ChurchOfficeField,
    GuardianFields,
    GuestFields,
    IdentityFields,
    InvitationFields,
    MinistriesField,
    NotesField,
} from "./person-form-fields";
import { usePersonForm, usePersonHref } from "./use-person-form";

const empty: RegisterPersonFormValues = {
    photo: { kind: "keep" },
    name: "",
    phone: "",
    email: "",
    birthDate: "",
    language: "",
    minor: false,
    guardianName: "",
    guardianPhone: "",
    guardianEmail: "",
    guest: false,
    guestFrom: "",
    churchOffice: "",
    notes: "",
    ministryIds: [],
    invite: false,
    inviteAsChurchAdministrator: false,
};

/** Registers a Person, in the Ministries the dialog was opened from. */
export function RegisterPersonForm({
    churchId,
    country,
    peoplePath,
    canWriteNotes,
    canManage,
    ministries,
    defaultMinistryIds = [],
    openAfterRegister = true,
}: RegisterPersonFormProps) {
    const t = useTranslations("People");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const personHref = usePersonHref(peoplePath);
    const schema = useMemo(() => registerPersonFormSchema(tValidation), [tValidation]);
    const form = useForm<RegisterPersonFormValues>({
        resolver: zodResolver(schema),
        defaultValues: {
            ...empty,
            // A leader of a single Ministry registers into it
            ministryIds: !canManage && ministries.length === 1 ? ministries.map(({ id }) => id) : defaultMinistryIds,
        },
    });
    const { submit, conflict } = usePersonForm(form, {
        send: (values, confirmDuplicate) => call(registerPersonAction, churchId, toRegisterPersonInput(values, confirmDuplicate)),
        onSaved: ({ id, name }, { invite }) => {
            toast.success(t(invite ? "registeredInvited" : "registered", { name }));
            if (openAfterRegister) router.push(personHref(id), { scroll: false });
        },
    });

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={submit} noValidate className="grid gap-4">
                <FieldGroup>
                    <IdentityFields
                        country={country}
                        peoplePath={peoplePath}
                        photo={null}
                        conflict={conflict}
                        saveAnywayLabel={t("registerAnyway")}
                    />
                    <GuardianFields country={country} />
                    <GuestFields />
                    {canManage && <ChurchOfficeField />}
                    {canWriteNotes && <NotesField />}
                    {ministries.length > 0 && (
                        <MinistriesField
                            ministries={ministries}
                            legend={t(canManage ? "ministriesField" : "ministriesFieldRequired")}
                            hint={canManage ? undefined : t("ministriesFieldHint")}
                        />
                    )}
                    {canManage && <InvitationFields />}
                </FieldGroup>
                <FormDialogFooter submitLabel={t("submit")} pendingLabel={t("submitting")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
