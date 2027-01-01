"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { PendingButton } from "@/components/pending-button";
import { PhoneInput } from "@/components/phone-input";
import { PhotoField } from "@/components/photo-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type {
    EditPersonFormValues,
    PersonChurchFormValues,
    PersonIdentityFormValues,
    RegisterPersonFormValues,
} from "@/features/persons/schemas";
import { localeNames, locales } from "@/i18n/config";
import { formatPhone, normalizePhone } from "@/lib/phone";
import type { PersonView } from "./person-view";
import { type PersonConflict, usePersonHref } from "./use-person-form";

// The groups of fields the three forms of a Person are made of, inside a react-hook-form `FormProvider`. Each reads by itself
// the values it shows, so typing in one does not draw the others.

/** The names of the values in `Values` of this type. */
type Named<Values, Type> = { [Name in keyof Values]: Values[Name] extends Type ? Name : never }[keyof Values] & string;
type AnyValues = RegisterPersonFormValues & EditPersonFormValues;

type TextFieldProps = Omit<ComponentProps<typeof Input>, "name" | "id"> & {
    name: Exclude<Named<AnyValues, string>, "language">;
    id: string;
    label: string;
};

/** A line of text. All of it is about someone else, so the browser never offers what it keeps of the reader. */
function TextField({ name, id, label, ...props }: TextFieldProps) {
    const { control } = useFormContext<AnyValues>();
    return (
        <Controller
            name={name}
            control={control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={id}>{label}</FieldLabel>
                    <Input {...props} {...field} id={id} autoComplete="off" aria-invalid={fieldState.invalid} />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
            )}
        />
    );
}

type CheckFieldProps = {
    name: Named<AnyValues, boolean>;
    id: string;
    label: string;
    hint?: string;
    className?: string;
    labelClassName?: string;
};

function CheckField({ name, id, label, hint, className, labelClassName = "font-normal" }: CheckFieldProps) {
    const { control } = useFormContext<AnyValues>();
    const text = (
        <FieldLabel id={`${id}-label`} htmlFor={id} className={labelClassName}>
            {label}
        </FieldLabel>
    );
    return (
        <Controller
            name={name}
            control={control}
            render={({ field }) => (
                <Field orientation="horizontal" className={className}>
                    {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                    <Checkbox
                        id={id}
                        aria-labelledby={`${id}-label`}
                        aria-describedby={hint ? `${id}-hint` : undefined}
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                    />
                    {hint ? (
                        <FieldContent>
                            {text}
                            <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
                        </FieldContent>
                    ) : (
                        text
                    )}
                </Field>
            )}
        />
    );
}

/** The photo, with the initials of the name being typed in its place. */
function PersonPhotoField({ current }: { current: string | null }) {
    const { control } = useFormContext<PersonIdentityFormValues>();
    const name = useWatch({ control, name: "name" });
    return (
        <Controller
            name="photo"
            control={control}
            render={({ field, fieldState }) => (
                <PhotoField
                    id="person-photo"
                    name={name}
                    current={current}
                    value={field.value}
                    onChange={field.onChange}
                    error={fieldState.error?.message}
                    chooseRef={field.ref}
                />
            )}
        />
    );
}

type ContactFieldProps = { conflict: PersonConflict };

function PersonPhoneField({ country, conflict, saveAnywayLabel }: ContactFieldProps & { country: string; saveAnywayLabel: string }) {
    const t = useTranslations("People");
    const { control, setValue } = useFormContext<PersonIdentityFormValues>();
    return (
        <Controller
            name="phone"
            control={control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="person-phone">{t("phone")}</FieldLabel>
                    <PhoneInput
                        {...field}
                        id="person-phone"
                        country={country}
                        autoComplete="off"
                        onChange={(value) => {
                            // Leaving the field rewrites the number: the same one is refused still
                            if (conflict.duplicate && normalizePhone(value, country) === normalizePhone(field.value, country))
                                return setValue("phone", value);
                            field.onChange(value);
                            if (conflict.duplicate) conflict.forget("duplicate");
                        }}
                        aria-invalid={fieldState.invalid}
                        aria-describedby="person-phone-hint"
                    />
                    <FieldDescription id="person-phone-hint">{t("phoneHint")}</FieldDescription>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    {conflict.duplicate && (
                        <PendingButton
                            type="button"
                            variant="outline"
                            size="sm"
                            className="self-start"
                            pending={conflict.saving}
                            onClick={conflict.saveAnyway}>
                            {saveAnywayLabel}
                        </PendingButton>
                    )}
                </Field>
            )}
        />
    );
}

function PersonEmailField({ peoplePath, conflict }: ContactFieldProps & { peoplePath: string }) {
    const t = useTranslations("People");
    const personHref = usePersonHref(peoplePath);
    const { control } = useFormContext<PersonIdentityFormValues>();
    const { emailTaken } = conflict;
    return (
        <Controller
            name="email"
            control={control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="person-email">{t("email")}</FieldLabel>
                    <Input
                        {...field}
                        onChange={(event) => {
                            field.onChange(event);
                            if (emailTaken) conflict.forget("emailTaken");
                        }}
                        id="person-email"
                        type="email"
                        autoComplete="off"
                        aria-invalid={fieldState.invalid}
                    />
                    {fieldState.invalid && (
                        <FieldError>
                            {fieldState.error?.message}{" "}
                            {emailTaken?.personId && (
                                <Link
                                    href={personHref(emailTaken.personId)}
                                    prefetch={false}
                                    scroll={false}
                                    onClick={conflict.close}
                                    className="underline underline-offset-3">
                                    {t("openPerson", { name: emailTaken.name })}
                                </Link>
                            )}
                        </FieldError>
                    )}
                </Field>
            )}
        />
    );
}

/** The Select can't hold an empty value: this one stands for "the Church's language". */
const CHURCH_LANGUAGE = "church";

function PersonLanguageField() {
    const t = useTranslations("People");
    const { control } = useFormContext<PersonIdentityFormValues>();
    return (
        <Controller
            name="language"
            control={control}
            render={({ field }) => (
                <Field>
                    <FieldLabel htmlFor="person-language">{t("language")}</FieldLabel>
                    <Select
                        items={{ [CHURCH_LANGUAGE]: t("churchLanguage"), ...localeNames }}
                        value={field.value || CHURCH_LANGUAGE}
                        onValueChange={(value) => field.onChange(value === CHURCH_LANGUAGE ? "" : value)}>
                        <SelectTrigger id="person-language" className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={CHURCH_LANGUAGE}>{t("churchLanguage")}</SelectItem>
                            {locales.map((locale) => (
                                <SelectItem key={locale} value={locale} lang={locale}>
                                    {localeNames[locale]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
            )}
        />
    );
}

type IdentityFieldsProps = ContactFieldProps & {
    country: string;
    peoplePath: string;
    /** The photo kept now; null = none */
    photo: string | null;
    saveAnywayLabel: string;
};

/** Identity and contacts of a Person without a login. */
export function IdentityFields({ country, peoplePath, photo, conflict, saveAnywayLabel }: IdentityFieldsProps) {
    const t = useTranslations("People");
    return (
        <>
            <PersonPhotoField current={photo} />
            <TextField name="name" id="person-name" label={t("name")} />
            <div className="grid gap-4 sm:grid-cols-2">
                <PersonPhoneField country={country} conflict={conflict} saveAnywayLabel={saveAnywayLabel} />
                <PersonEmailField peoplePath={peoplePath} conflict={conflict} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="birthDate" id="person-birth-date" type="date" label={t("birthDateOptional")} />
                <PersonLanguageField />
            </div>
        </>
    );
}

export function RemindersField() {
    const t = useTranslations("People");
    return <CheckField name="receiveReminders" id="person-reminders" label={t("receiveReminders")} hint={t("receiveRemindersHint")} />;
}

/** The Minor mark and, with it, the Guardian. */
export function GuardianFields({ country }: { country: string }) {
    const t = useTranslations("People");
    const { control } = useFormContext<PersonChurchFormValues>();
    const minor = useWatch({ control, name: "minor" });
    return (
        <>
            <CheckField name="minor" id="person-minor" label={t("minor")} labelClassName="" />
            {minor && (
                <>
                    <p className="text-sm text-muted-foreground">{t("guardianHint")}</p>
                    <TextField name="guardianName" id="person-guardianName" label={t("guardianName")} />
                    <Controller
                        name="guardianPhone"
                        control={control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor="person-guardianPhone">{t("guardianPhone")}</FieldLabel>
                                <PhoneInput
                                    {...field}
                                    id="person-guardianPhone"
                                    country={country}
                                    autoComplete="off"
                                    aria-invalid={fieldState.invalid}
                                />
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </Field>
                        )}
                    />
                    <TextField name="guardianEmail" id="person-guardianEmail" type="email" label={t("guardianEmail")} />
                </>
            )}
        </>
    );
}

/** The Guest mark and where they come from. */
export function GuestFields() {
    const t = useTranslations("People");
    const { control } = useFormContext<PersonChurchFormValues>();
    const guest = useWatch({ control, name: "guest" });
    return (
        <>
            <CheckField name="guest" id="person-guest" label={t("guest")} />
            {guest && <TextField name="guestFrom" id="person-guest-from" label={t("guestFromField")} />}
        </>
    );
}

export function ChurchOfficeField() {
    const t = useTranslations("People");
    return (
        <TextField
            name="churchOffice"
            id="person-church-office"
            label={t("churchOfficeField")}
            placeholder={t("churchOfficePlaceholder")}
        />
    );
}

/** Rendered only for who may write notes. */
export function NotesField() {
    const t = useTranslations("People");
    const { control } = useFormContext<PersonChurchFormValues>();
    return (
        <Controller
            name="notes"
            control={control}
            render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="person-notes">{t("notesField")}</FieldLabel>
                    <Textarea {...field} id="person-notes" aria-invalid={fieldState.invalid} aria-describedby="person-notes-hint" />
                    <FieldDescription id="person-notes-hint">{t("notesHint")}</FieldDescription>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
            )}
        />
    );
}

/** The Ministries the new Person starts serving in; `legend` and `hint` say whether one is needed. */
export function MinistriesField({
    ministries,
    legend,
    hint,
}: {
    ministries: { id: string; name: string }[];
    legend: string;
    hint?: ReactNode;
}) {
    const { control } = useFormContext<RegisterPersonFormValues>();
    return (
        <Controller
            name="ministryIds"
            control={control}
            render={({ field, fieldState }) => (
                <FieldSet
                    className="gap-2"
                    data-invalid={fieldState.invalid}
                    aria-describedby={hint ? "person-ministries-hint" : undefined}>
                    <legend className="mb-2 text-base font-medium">{legend}</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                        {ministries.map((ministry, index) => {
                            const id = `person-ministry-${ministry.id}`;
                            return (
                                <Field key={ministry.id} orientation="horizontal" className="w-auto">
                                    <Checkbox
                                        // Where a refusal of the whole group takes the focus
                                        ref={index === 0 ? field.ref : undefined}
                                        id={id}
                                        aria-labelledby={`${id}-label`}
                                        checked={field.value.includes(ministry.id)}
                                        onCheckedChange={(checked) =>
                                            // In the list's order: one unticked and ticked again is no change
                                            field.onChange(
                                                ministries
                                                    .map(({ id }) => id)
                                                    .filter((id) => (id === ministry.id ? checked === true : field.value.includes(id))),
                                            )
                                        }
                                    />
                                    <FieldLabel id={`${id}-label`} htmlFor={id} className="font-normal">
                                        {ministry.name}
                                    </FieldLabel>
                                </Field>
                            );
                        })}
                    </div>
                    {hint && <FieldDescription id="person-ministries-hint">{hint}</FieldDescription>}
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </FieldSet>
            )}
        />
    );
}

/** Inviting the new Person to a login, as a Church administrator or not. */
export function InvitationFields() {
    const t = useTranslations("People");
    const { control } = useFormContext<RegisterPersonFormValues>();
    const invite = useWatch({ control, name: "invite" });
    return (
        <>
            <CheckField name="invite" id="person-invite" label={t("inviteField")} hint={t("inviteFieldHint")} />
            {invite && (
                <CheckField
                    name="inviteAsChurchAdministrator"
                    id="person-invite-administrator"
                    label={t("inviteAsAdministrator")}
                    className="ps-6"
                />
            )}
        </>
    );
}

/** What changing the e-mail does to the Person's Invitation, said before saving: one not sent yet only ends with no e-mail. */
export function InvitationNotice({ person }: { person: PersonView }) {
    const t = useTranslations("People");
    const { control } = useFormContext<PersonIdentityFormValues>();
    const email = useWatch({ control, name: "email" }).trim().toLowerCase();
    if (!person.invitation || email === (person.email ?? "")) return null;
    const sent = person.invitation.sentAt !== null;
    if (!sent && email !== "") return null;
    return (
        <div role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
            <p>{t(sent ? "emailCancelsInvitation" : "noEmailCancelsInvitation", { name: person.name })}</p>
        </div>
    );
}

/** What the Church keeps about a Person, as the fields of an edit start. */
export const churchValuesOf = (person: PersonView, country: string): PersonChurchFormValues => ({
    minor: person.minor,
    guardianName: person.guardian?.name ?? "",
    guardianPhone: person.guardian?.phone ? formatPhone(person.guardian.phone, country) : "",
    guardianEmail: person.guardian?.email ?? "",
    guest: person.guest,
    guestFrom: person.guestFrom ?? "",
    churchOffice: person.churchOffice ?? "",
    notes: person.notes ?? "",
});
