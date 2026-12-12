"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PencilIcon, UserPlusIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { PhoneInput } from "@/components/phone-input";
import { type PhotoChoice, PhotoField, photoUploadIdOf } from "@/components/photo-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
    type EmailTakenDetails,
    type PossibleDuplicateDetails,
    type RegisterPersonFormValues,
    registerPersonFormSchema,
    guardianFormField,
    toRegisterPersonInput,
    toUpdatePersonInput,
} from "@/features/persons/schemas";
import type { MinistryColor } from "@/features/ministries/schemas";
import { localeNames, locales } from "@/i18n/config";
import { formatPhone } from "@/lib/phone";
import { registerPersonAction, updatePersonAction } from "./actions";
import { type PersonView, peopleHref } from "./person-view";

const empty: RegisterPersonFormValues = {
    minor: false,
    guardianName: "",
    guardianPhone: "",
    guardianEmail: "",
    name: "",
    phone: "",
    email: "",
    birthDate: "",
    language: "",
    guest: false,
    receiveReminders: true,
    guestFrom: "",
    churchOffice: "",
    notes: "",
    ministryIds: [],
    invite: false,
    inviteAsChurchAdministrator: false,
};

/** The Select can't hold an empty value: this one stands for "the Church's language". */
const CHURCH_LANGUAGE = "church";

/** The service's refusals of a photo, shown under the photo field. */
const PHOTO_CODES = new Set(["FILE_TOO_LARGE", "UNSUPPORTED_FILE_TYPE", "UPLOAD_NOT_CLAIMABLE"]);

/** Where each service refusal is shown in the form. */
const fieldOfCode: Record<string, keyof RegisterPersonFormValues> = {
    PERSON_NAME_REQUIRED: "name",
    CONTACT_REQUIRED: "phone",
    GUARDIAN_CONTACT_REQUIRED: "guardianPhone",
    PHONE_INVALID: "phone",
    EMAIL_INVALID: "email",
    EMAIL_REQUIRED: "email",
    BIRTH_DATE_INVALID: "birthDate",
    MINISTRY_REQUIRED: "ministryIds",
};

/** The form filled with a Person as the Church keeps them, for editing. */
const valuesOf = (person: PersonView, country: string): RegisterPersonFormValues => ({
    minor: person.minor,
    guardianName: person.guardian?.name ?? "",
    guardianPhone: person.guardian?.phone ?? "",
    guardianEmail: person.guardian?.email ?? "",
    name: person.name,
    phone: person.phone ? formatPhone(person.phone, country) : "",
    email: person.email ?? "",
    birthDate: person.birthDate ?? "",
    language: person.language ?? "",
    guest: person.guest,
    receiveReminders: person.receiveReminders ?? true,
    guestFrom: person.guestFrom ?? "",
    churchOffice: person.churchOffice ?? "",
    notes: person.notes ?? "",
    ministryIds: [],
    invite: false,
    inviteAsChurchAdministrator: false,
});

type PersonFormDialogProps = {
    churchId: string;
    /** The Church's country: the phone starts at its prefix */
    country: string;
    /** Whether the registrant or editor writes notes (the Church's administrators) */
    canWriteNotes: boolean;
};

/** A Ministry the registrant may put the new Person in. */
export type MinistryOption = { id: string; name: string; color: MinistryColor };

type RegisterPersonDialogProps = PersonFormDialogProps & {
    /**
     * Whether the registrant manages the Church's people (its administrators): invites, gives the church office and
     * may register someone in no Ministry. A Ministry leader registers into at least one of theirs, and nothing more
     */
    canManage: boolean;
    /** The Ministries the registrant may add people to, offered as checkboxes */
    ministries: MinistryOption[];
    /** Checked when the dialog opens (the Ministry it was opened from) */
    defaultMinistryIds?: string[];
    /** Open the new Person over the People list afterwards (default); false stays on the page */
    openAfterRegister?: boolean;
};

/** Registering a Person: the button atop the People list (and on a Ministry page) and its dialog. */
export function RegisterPersonDialog(props: RegisterPersonDialogProps) {
    return <PersonFormDialog {...props} />;
}

/**
 * Editing a Person (the Church's administrators): the registration's form, filled. A Person with a login keeps their
 * own name and contacts, so only what the Church keeps about them is shown.
 */
export function EditPersonDialog({ person, ...props }: PersonFormDialogProps & { person: PersonView }) {
    return <PersonFormDialog {...props} person={person} />;
}

function PersonFormDialog({
    churchId,
    country,
    canWriteNotes,
    canManage = false,
    ministries = [],
    defaultMinistryIds = [],
    openAfterRegister = true,
    person,
}: PersonFormDialogProps & Partial<Omit<RegisterPersonDialogProps, keyof PersonFormDialogProps>> & { person?: PersonView }) {
    const t = useTranslations("People");
    const tValidation = useTranslations("Validation");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [open, setOpen] = useState(false);
    const [emailTaken, setEmailTaken] = useState<EmailTakenDetails>();
    const [duplicate, setDuplicate] = useState<PossibleDuplicateDetails>();
    /** Someone else changed the Person since the dialog opened */
    const [stale, setStale] = useState(false);
    const [photo, setPhoto] = useState<PhotoChoice>({ kind: "keep" });
    const [photoError, setPhotoError] = useState<string>();
    const editing = person !== undefined;
    /** Editing is the administrators'; a Ministry leader's registration needs one of their Ministries */
    const manages = editing || canManage;
    // A leader of a single Ministry registers into it
    const startingMinistryIds = !manages && ministries.length === 1 ? [ministries[0]!.id] : defaultMinistryIds;
    /** Of a login's Person only what the Church keeps is edited */
    const linkOnly = person?.hasLogin === true;
    const schema = useMemo(() => registerPersonFormSchema(tValidation), [tValidation]);
    const form = useForm<RegisterPersonFormValues>({ resolver: zodResolver(schema), defaultValues: empty });
    const minor = useWatch({ control: form.control, name: "minor" });
    const guest = useWatch({ control: form.control, name: "guest" });
    const name = useWatch({ control: form.control, name: "name" });
    const email = useWatch({ control: form.control, name: "email" });
    const invite = useWatch({ control: form.control, name: "invite" });
    /** What an e-mail change does to the Person's Invitation, said before saving: one not sent yet only ends with no e-mail */
    const emailChanged = email.trim().toLowerCase() !== (person?.email ?? "");
    const sent = Boolean(person?.invitation?.sentAt);
    const cancelsInvitation = Boolean(person?.invitation) && emailChanged && (sent || email.trim() === "");

    const clearWarnings = () => {
        setEmailTaken(undefined);
        setDuplicate(undefined);
        setStale(false);
        setPhotoError(undefined);
    };

    const openChange = (next: boolean) => {
        setOpen(next);
        // Opening an edit starts from the Person as the page last read them; a registration from its Ministries
        if (next && person) form.reset(valuesOf(person, country));
        if (next && !person) form.reset({ ...empty, ministryIds: startingMinistryIds });
        if (!next) {
            form.reset(empty);
            clearWarnings();
            setPhoto({ kind: "keep" });
        }
    };

    /** After someone else's change: read the Person again, to edit from their version. */
    const reload = () => {
        openChange(false);
        router.refresh();
    };

    async function save(values: RegisterPersonFormValues, confirmDuplicate = false) {
        clearWarnings();
        // A login's Person keeps their own photo: only a Person without a login sends one
        const photoUploadId = linkOnly ? undefined : photoUploadIdOf(photo);
        const result = person
            ? await updatePersonAction(
                  churchId,
                  person.id,
                  {
                      ...toUpdatePersonInput(values, { hasLogin: person.hasLogin === true, canWriteNotes, confirmDuplicate }),
                      ...(photoUploadId !== undefined && { photoUploadId }),
                  },
                  person.updatedAt,
              )
            : await registerPersonAction(churchId, {
                  ...toRegisterPersonInput(values, confirmDuplicate),
                  ...(photoUploadId && { photoUploadId }),
              });
        if (result.ok) {
            toast.success(t(editing ? "saved" : values.invite ? "registeredInvited" : "registered", { name: result.data.name }));
            openChange(false);
            // The new Person opens over the list
            if (!editing && openAfterRegister)
                router.push(peopleHref(pathname, searchParams, { person: result.data.id, tab: "data" }), { scroll: false });
            return;
        }
        if (result.code === "STALE_RESOURCE") return setStale(true);
        if (result.code === "EMAIL_TAKEN") return setEmailTaken(result.details as EmailTakenDetails);
        if (result.code === "POSSIBLE_DUPLICATE") return setDuplicate(result.details as PossibleDuplicateDetails);
        if (result.code && PHOTO_CODES.has(result.code)) return setPhotoError(result.error);
        const details = result.details;
        const sourceField = details && typeof details === "object" && "field" in details ? guardianFormField(details.field) : undefined;
        const field = sourceField ?? (result.code && fieldOfCode[result.code]);
        if (field) return form.setError(field, { message: result.error });
        for (const [name, messages] of Object.entries(result.fieldErrors ?? {})) {
            form.setError(name as keyof RegisterPersonFormValues, { message: messages?.[0] });
        }
        toast.error(result.error);
    }

    const submitting = form.formState.isSubmitting;
    const languageItems = { [CHURCH_LANGUAGE]: t("churchLanguage"), ...localeNames };

    return (
        <Dialog open={open} onOpenChange={openChange}>
            {editing ? (
                <DialogTrigger render={<Button variant="outline" size="sm" />}>
                    <PencilIcon /> {t("edit")}
                </DialogTrigger>
            ) : (
                <DialogTrigger render={<Button />}>
                    <UserPlusIcon /> {t("register")}
                </DialogTrigger>
            )}
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <form method="post" onSubmit={form.handleSubmit((values) => save(values))} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{person ? t("editTitle", { name: person.name }) : t("register")}</DialogTitle>
                        <DialogDescription>
                            {linkOnly ? t("editLoginDescription") : editing ? t("editDescription") : t("registerDescription")}
                        </DialogDescription>
                    </DialogHeader>
                    <FieldGroup>
                        {!linkOnly && (
                            <>
                                <PhotoField
                                    id="person-photo"
                                    name={name}
                                    current={person?.photo ?? null}
                                    value={photo}
                                    onChange={(choice) => {
                                        setPhoto(choice);
                                        setPhotoError(undefined);
                                    }}
                                    error={photoError}
                                />
                                <Controller
                                    name="name"
                                    control={form.control}
                                    render={({ field, fieldState }) => (
                                        <Field data-invalid={fieldState.invalid}>
                                            <FieldLabel htmlFor="person-name">{t("name")}</FieldLabel>
                                            <Input {...field} id="person-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                        </Field>
                                    )}
                                />
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Controller
                                        name="phone"
                                        control={form.control}
                                        render={({ field, fieldState }) => (
                                            <Field data-invalid={fieldState.invalid}>
                                                <FieldLabel htmlFor="person-phone">{t("phone")}</FieldLabel>
                                                <PhoneInput
                                                    id="person-phone"
                                                    country={country}
                                                    value={field.value}
                                                    onChange={(value) => {
                                                        field.onChange(value);
                                                        setDuplicate(undefined);
                                                    }}
                                                    onBlur={field.onBlur}
                                                    aria-invalid={fieldState.invalid}
                                                    aria-describedby="person-phone-hint"
                                                />
                                                <FieldDescription id="person-phone-hint">{t("phoneHint")}</FieldDescription>
                                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                            </Field>
                                        )}
                                    />
                                    <Controller
                                        name="email"
                                        control={form.control}
                                        render={({ field, fieldState }) => (
                                            <Field data-invalid={fieldState.invalid || Boolean(emailTaken)}>
                                                <FieldLabel htmlFor="person-email">{t("email")}</FieldLabel>
                                                <Input
                                                    {...field}
                                                    onChange={(event) => {
                                                        field.onChange(event);
                                                        setEmailTaken(undefined);
                                                    }}
                                                    id="person-email"
                                                    type="email"
                                                    autoComplete="off"
                                                    aria-invalid={fieldState.invalid || Boolean(emailTaken)}
                                                />
                                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                                {emailTaken && (
                                                    <FieldError>
                                                        {emailTaken.inactive
                                                            ? t("emailTakenInactive", { name: emailTaken.name })
                                                            : t("emailTaken", { name: emailTaken.name })}{" "}
                                                        {emailTaken.personId && (
                                                            <Link
                                                                href={peopleHref(pathname, searchParams, {
                                                                    person: emailTaken.personId,
                                                                    tab: "data",
                                                                })}
                                                                scroll={false}
                                                                onClick={() => openChange(false)}
                                                                className="underline underline-offset-3">
                                                                {t("openPerson", { name: emailTaken.name })}
                                                            </Link>
                                                        )}
                                                    </FieldError>
                                                )}
                                            </Field>
                                        )}
                                    />
                                </div>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Controller
                                        name="birthDate"
                                        control={form.control}
                                        render={({ field, fieldState }) => (
                                            <Field data-invalid={fieldState.invalid}>
                                                <FieldLabel htmlFor="person-birth-date">{t("birthDateOptional")}</FieldLabel>
                                                <Input {...field} id="person-birth-date" type="date" aria-invalid={fieldState.invalid} />
                                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                            </Field>
                                        )}
                                    />
                                    <Controller
                                        name="language"
                                        control={form.control}
                                        render={({ field }) => (
                                            <Field>
                                                <FieldLabel htmlFor="person-language">{t("language")}</FieldLabel>
                                                <Select
                                                    items={languageItems}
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
                                </div>
                                {person && (
                                    <Controller
                                        name="receiveReminders"
                                        control={form.control}
                                        render={({ field }) => (
                                            <Field orientation="horizontal">
                                                <Checkbox
                                                    id="person-reminders"
                                                    aria-labelledby="person-reminders-label"
                                                    aria-describedby="person-reminders-hint"
                                                    checked={field.value}
                                                    onCheckedChange={(checked) => field.onChange(checked === true)}
                                                />
                                                <FieldContent>
                                                    <FieldLabel
                                                        id="person-reminders-label"
                                                        htmlFor="person-reminders"
                                                        className="font-normal">
                                                        {t("receiveReminders")}
                                                    </FieldLabel>
                                                    <FieldDescription id="person-reminders-hint">
                                                        {t("receiveRemindersHint")}
                                                    </FieldDescription>
                                                </FieldContent>
                                            </Field>
                                        )}
                                    />
                                )}
                            </>
                        )}
                        <Controller
                            name="minor"
                            control={form.control}
                            render={({ field }) => (
                                <Field orientation="horizontal">
                                    <Checkbox
                                        id="person-minor"
                                        aria-labelledby="person-minor-label"
                                        checked={field.value}
                                        onCheckedChange={(checked) => field.onChange(checked === true)}
                                    />
                                    <FieldLabel id="person-minor-label" htmlFor="person-minor">
                                        {t("minor")}
                                    </FieldLabel>
                                </Field>
                            )}
                        />
                        {minor && (
                            <>
                                <p className="text-sm text-muted-foreground">{t("guardianHint")}</p>
                                {(["guardianName", "guardianPhone", "guardianEmail"] as const).map((name) => (
                                    <Controller
                                        key={name}
                                        name={name}
                                        control={form.control}
                                        render={({ field, fieldState }) => (
                                            <Field data-invalid={fieldState.invalid}>
                                                <FieldLabel htmlFor={`person-${name}`}>{t(name)}</FieldLabel>
                                                {name === "guardianPhone" ? (
                                                    <PhoneInput
                                                        {...field}
                                                        id={`person-${name}`}
                                                        country={country}
                                                        aria-invalid={fieldState.invalid}
                                                    />
                                                ) : (
                                                    <Input
                                                        {...field}
                                                        id={`person-${name}`}
                                                        type={name === "guardianEmail" ? "email" : "text"}
                                                        aria-invalid={fieldState.invalid}
                                                    />
                                                )}
                                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                            </Field>
                                        )}
                                    />
                                ))}
                            </>
                        )}
                        <Controller
                            name="guest"
                            control={form.control}
                            render={({ field }) => (
                                <Field orientation="horizontal">
                                    {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                                    <Checkbox
                                        id="person-guest"
                                        aria-labelledby="person-guest-label"
                                        checked={field.value}
                                        onCheckedChange={(checked) => field.onChange(checked === true)}
                                    />
                                    <FieldLabel id="person-guest-label" htmlFor="person-guest" className="font-normal">
                                        {t("guest")}
                                    </FieldLabel>
                                </Field>
                            )}
                        />
                        {guest && (
                            <Controller
                                name="guestFrom"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="person-guest-from">{t("guestFromField")}</FieldLabel>
                                        <Input {...field} id="person-guest-from" autoComplete="off" aria-invalid={fieldState.invalid} />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        )}
                        {manages && (
                            <Controller
                                name="churchOffice"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="person-church-office">{t("churchOfficeField")}</FieldLabel>
                                        <Input
                                            {...field}
                                            id="person-church-office"
                                            autoComplete="off"
                                            placeholder={t("churchOfficePlaceholder")}
                                            aria-invalid={fieldState.invalid}
                                        />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        )}
                        {canWriteNotes && (
                            <Controller
                                name="notes"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="person-notes">{t("notesField")}</FieldLabel>
                                        <Textarea
                                            {...field}
                                            id="person-notes"
                                            aria-invalid={fieldState.invalid}
                                            aria-describedby="person-notes-hint"
                                        />
                                        <FieldDescription id="person-notes-hint">{t("notesHint")}</FieldDescription>
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        )}
                        {!editing && ministries.length > 0 && (
                            <Controller
                                name="ministryIds"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <fieldset
                                        className="flex flex-col gap-2"
                                        aria-invalid={fieldState.invalid}
                                        aria-describedby={manages ? undefined : "person-ministries-hint"}>
                                        <legend className="mb-2 text-sm font-medium">
                                            {t(manages ? "ministriesField" : "ministriesFieldRequired")}
                                        </legend>
                                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                                            {ministries.map((ministry) => {
                                                const id = `person-ministry-${ministry.id}`;
                                                return (
                                                    <Field key={ministry.id} orientation="horizontal" className="w-auto">
                                                        <Checkbox
                                                            id={id}
                                                            aria-labelledby={`${id}-label`}
                                                            checked={field.value.includes(ministry.id)}
                                                            onCheckedChange={(checked) =>
                                                                field.onChange(
                                                                    checked === true
                                                                        ? [...field.value, ministry.id]
                                                                        : field.value.filter((value) => value !== ministry.id),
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
                                        {!manages && (
                                            <FieldDescription id="person-ministries-hint">{t("ministriesFieldHint")}</FieldDescription>
                                        )}
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </fieldset>
                                )}
                            />
                        )}
                        {canManage && !editing && (
                            <>
                                <Controller
                                    name="invite"
                                    control={form.control}
                                    render={({ field }) => (
                                        <Field orientation="horizontal">
                                            <Checkbox
                                                id="person-invite"
                                                aria-labelledby="person-invite-label"
                                                aria-describedby="person-invite-hint"
                                                checked={field.value}
                                                onCheckedChange={(checked) => field.onChange(checked === true)}
                                            />
                                            <div className="flex flex-col gap-1">
                                                <FieldLabel id="person-invite-label" htmlFor="person-invite" className="font-normal">
                                                    {t("inviteField")}
                                                </FieldLabel>
                                                <FieldDescription id="person-invite-hint">{t("inviteFieldHint")}</FieldDescription>
                                            </div>
                                        </Field>
                                    )}
                                />
                                {invite && (
                                    <Controller
                                        name="inviteAsChurchAdministrator"
                                        control={form.control}
                                        render={({ field }) => (
                                            <Field orientation="horizontal" className="ps-6">
                                                <Checkbox
                                                    id="person-invite-administrator"
                                                    aria-labelledby="person-invite-administrator-label"
                                                    checked={field.value}
                                                    onCheckedChange={(checked) => field.onChange(checked === true)}
                                                />
                                                <FieldLabel
                                                    id="person-invite-administrator-label"
                                                    htmlFor="person-invite-administrator"
                                                    className="font-normal">
                                                    {t("inviteAsAdministrator")}
                                                </FieldLabel>
                                            </Field>
                                        )}
                                    />
                                )}
                            </>
                        )}
                        {cancelsInvitation && (
                            <div role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
                                <p>{t(sent ? "emailCancelsInvitation" : "noEmailCancelsInvitation", { name: person?.name ?? "" })}</p>
                            </div>
                        )}
                        {duplicate && (
                            <div role="alert" className="flex flex-col gap-2 rounded-lg bg-secondary p-3 text-secondary-foreground">
                                <p>{t("duplicate", { names: duplicate.names.join(", ") })}</p>
                                <div>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={submitting}
                                        onClick={form.handleSubmit((values) => save(values, true))}>
                                        {editing ? t("saveAnyway") : t("registerAnyway")}
                                    </Button>
                                </div>
                            </div>
                        )}
                        {stale && (
                            <div role="alert" className="flex flex-col gap-2 rounded-lg bg-secondary p-3 text-secondary-foreground">
                                <p>{t("stale", { name: person?.name ?? "" })}</p>
                                <div>
                                    <Button type="button" variant="outline" size="sm" onClick={reload}>
                                        {t("reload")}
                                    </Button>
                                </div>
                            </div>
                        )}
                    </FieldGroup>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => openChange(false)}>
                            {t("cancel")}
                        </Button>
                        <Button type="submit" disabled={submitting}>
                            {editing ? (submitting ? t("saving") : t("save")) : submitting ? t("submitting") : t("submit")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
