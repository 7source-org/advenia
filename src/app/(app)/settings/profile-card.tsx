"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure, toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PhoneInput } from "@/components/phone-input";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import { AVATAR_MAX_BYTES, AVATAR_MAX_SIZE_MB, AVATAR_TYPES } from "@/features/avatars/schemas";
import { type MyProfile, type ProfileFormValues, profileFormSchema, toUpdateProfileInput } from "@/features/persons/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { formatPhone } from "@/lib/phone";
import { removeAvatarAction, saveProfileAction, uploadAvatarAction } from "./actions";
import { EmailChangeDialog } from "./email-change-dialog";

/** The service's codes that belong to one field of the form. */
const fieldOfCode: Record<string, keyof ProfileFormValues> = {
    PERSON_NAME_REQUIRED: "name",
    PHONE_INVALID: "phone",
    BIRTH_DATE_INVALID: "birthDate",
};

const valuesOf = (profile: MyProfile): ProfileFormValues => ({
    name: profile.name,
    phone: profile.phone ? formatPhone(profile.phone, profile.phoneCountry ?? "") : "",
    birthDate: profile.birthDate ?? "",
});

/**
 * The person's own identity, seen at once in every Church they serve: photo, name, phone and birth date, and the
 * e-mail, changed only by confirming from the old address and verifying the new one.
 */
export function ProfileCard({ profile, emailChangeError }: { profile: MyProfile; emailChangeError: string | null }) {
    const t = useTranslations("Settings");
    const common = useTranslations("Common");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => profileFormSchema(tValidation), [tValidation]);
    const form = useForm<ProfileFormValues>({ resolver: zodResolver(schema), defaultValues: valuesOf(profile) });
    const page = usePageForm(form, { values: valuesOf(profile), version: undefined }, { focus: "name", fieldOfCode });

    async function save(values: ProfileFormValues) {
        if (!form.formState.isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            () => call(saveProfileAction, toUpdateProfileInput(values)),
            ({ phone, birthDate }) => ({ values: valuesOf({ ...profile, name: values.name, phone, birthDate }), version: undefined }),
        );
        if (!result.ok) return;
        toast.success(t("profileSaved"));
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("profileTitle")}</CardTitle>
                <CardDescription>{t("profileDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6">
                <ProfilePicture user={profile} />
                <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                    <FieldGroup>
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="profile-name">{t("profileName")}</FieldLabel>
                                    <Input {...field} id="profile-name" autoComplete="name" aria-invalid={fieldState.invalid} />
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
                                        <FieldLabel htmlFor="profile-phone">{t("profilePhone")}</FieldLabel>
                                        <PhoneInput
                                            id="profile-phone"
                                            ref={field.ref}
                                            country={profile.phoneCountry ?? ""}
                                            autoComplete="tel"
                                            value={field.value}
                                            onChange={field.onChange}
                                            onBlur={field.onBlur}
                                            aria-invalid={fieldState.invalid}
                                            aria-describedby="profile-phone-hint"
                                        />
                                        <FieldDescription id="profile-phone-hint">
                                            {profile.phoneCountry ? t("profilePhoneHint") : t("profilePhoneInternational")}
                                        </FieldDescription>
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                            <Controller
                                name="birthDate"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="profile-birth-date">{t("profileBirthDate")}</FieldLabel>
                                        <Input {...field} id="profile-birth-date" type="date" aria-invalid={fieldState.invalid} />
                                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                    </Field>
                                )}
                            />
                        </div>
                    </FieldGroup>
                    <ActionFailure failure={failureOf(form)} />
                    <div>
                        <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("saving")}>
                            {t("saveProfile")}
                        </PendingButton>
                    </div>
                </form>
                {page.question}
                <EmailChangeDialog email={profile.email} error={emailChangeError} />
            </CardContent>
        </Card>
    );
}

function ProfilePicture({ user }: { user: { name: string; image: string | null } }) {
    const t = useTranslations("Settings");
    const tErrors = useTranslations("Errors.codes");
    const call = useServerAction();
    const input = useRef<HTMLInputElement>(null);
    const [pending, startTransition] = useTransition();
    const confirmRemove = useConfirmDialog();

    function upload(file: File | undefined) {
        if (!file) return;
        // Quick feedback before sending — the server checks again (by content, not by the declared type)
        if (file.size > AVATAR_MAX_BYTES) return toast.error(tErrors("FILE_TOO_LARGE"));
        if (!(AVATAR_TYPES as readonly string[]).includes(file.type)) return toast.error(tErrors("UNSUPPORTED_FILE_TYPE"));

        const formData = new FormData();
        formData.set("file", file);
        startTransition(async () => {
            const result = await call(uploadAvatarAction, formData);
            if (!result.ok) return void toastFailure(result);
            toast.success(t("avatarSaved"));
        });
    }

    async function remove() {
        const result = await call(removeAvatarAction);
        if (result.ok) toast.success(t("avatarRemoved"));
        return result;
    }

    return (
        <div className="flex flex-wrap items-center gap-4">
            <UserAvatar user={user} alt={user.name} className="size-16" />
            <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                    <input
                        ref={input}
                        type="file"
                        accept={AVATAR_TYPES.join(",")}
                        aria-label={t("uploadAvatar")}
                        className="hidden"
                        onChange={(event) => {
                            upload(event.target.files?.[0]);
                            event.target.value = ""; // choosing the same file again still triggers onChange
                        }}
                    />
                    <PendingButton
                        type="button"
                        variant="outline"
                        pending={pending}
                        pendingLabel={t("saving")}
                        onClick={() => input.current?.click()}>
                        {t("uploadAvatar")}
                    </PendingButton>
                    {user.image && (
                        <Button type="button" variant="ghost" disabled={pending} onClick={confirmRemove.show}>
                            {t("removeAvatar")}
                        </Button>
                    )}
                </div>
                <p className="text-sm text-muted-foreground">{t("avatarDescription", { max: AVATAR_MAX_SIZE_MB })}</p>
            </div>
            <ConfirmDialog
                open={confirmRemove.open}
                onOpenChange={confirmRemove.onOpenChange}
                title={t("removeAvatarTitle")}
                description={t("removeAvatarDescription")}
                confirmLabel={t("removeAvatar")}
                destructive
                onConfirm={remove}
            />
        </div>
    );
}
