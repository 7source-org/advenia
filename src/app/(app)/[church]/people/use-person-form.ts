import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { FieldPath, UseFormReturn } from "react-hook-form";
import { useDialogForm } from "@/components/form-dialog";
import {
    type EmailTakenDetails,
    type PersonChurchFormValues,
    type PossibleDuplicateDetails,
    type RegisterPersonFormValues,
    guardianFormField,
} from "@/features/persons/schemas";
import type { ActionResult } from "@/lib/action";
import { applyRefusal } from "@/lib/form-refusal";
import { peopleHref } from "./person-view";

/** Where each service refusal is shown; a form without the field shows it above its buttons. */
const fieldOfCode: Record<string, keyof RegisterPersonFormValues> = {
    PERSON_NAME_REQUIRED: "name",
    CONTACT_REQUIRED: "phone",
    GUARDIAN_CONTACT_REQUIRED: "guardianPhone",
    PHONE_INVALID: "phone",
    EMAIL_INVALID: "email",
    EMAIL_REQUIRED: "email",
    BIRTH_DATE_INVALID: "birthDate",
    MINISTRY_REQUIRED: "ministryIds",
    EMAIL_TAKEN: "email",
    POSSIBLE_DUPLICATE: "phone",
    FILE_TOO_LARGE: "photo",
    UNSUPPORTED_FILE_TYPE: "photo",
    UPLOAD_NOT_CLAIMABLE: "photo",
};

/** Someone else in the Church has the e-mail or the phone typed. */
export type PersonConflict = {
    emailTaken?: EmailTakenDetails;
    duplicate?: PossibleDuplicateDetails;
    /** The e-mail or the phone changed: what was said of it no longer holds */
    forget: (what: "emailTaken" | "duplicate") => void;
    /** Saves although someone has the phone */
    saveAnyway: () => void;
    saving: boolean;
    /** Closes the dialog, as the link to who has the e-mail is followed */
    close: () => void;
};

type Saved = { id: string; name: string };

type PersonFormOptions<Values> = {
    /** Calls the form's own action, with the version its Person was opened with */
    send: (values: Values, confirmDuplicate: boolean) => Promise<ActionResult<Saved>>;
    onSaved: (person: Saved, values: Values) => void;
};

/**
 * What the three forms of a Person share: saving, each refusal on its field and who already has the contact. When someone
 * else changed the Person first, the text stays and `FormDialogFooter` offers their version.
 */
export function usePersonForm<Values extends PersonChurchFormValues>(
    form: UseFormReturn<Values>,
    { send, onSaved }: PersonFormOptions<Values>,
) {
    const t = useTranslations("People");
    const [found, setFound] = useState<Pick<PersonConflict, "emailTaken" | "duplicate">>({});
    const saving = form.formState.isSubmitting;
    const { close } = useDialogForm({ dirty: form.formState.isDirty, saving });

    async function save(values: Values, confirmDuplicate: boolean) {
        const result = await send(values, confirmDuplicate);
        if (result.ok) {
            close();
            onSaved(result.data, values);
            return;
        }
        const { code, details } = result;
        const emailTaken = code === "EMAIL_TAKEN" ? (details as EmailTakenDetails) : undefined;
        const duplicate = code === "POSSIBLE_DUPLICATE" ? (details as PossibleDuplicateDetails) : undefined;
        // Only now: "Register anyway" keeps its place, and the focus, while it works
        setFound({ emailTaken, duplicate });
        const error = emailTaken
            ? t(emailTaken.inactive ? "emailTakenInactive" : "emailTaken", { name: emailTaken.name })
            : duplicate
              ? t("duplicate", { names: duplicate.names.join(", ") })
              : result.error;
        // The same code may be about the Guardian's contact: its details say so
        const guardianField = details && typeof details === "object" && "field" in details ? guardianFormField(details.field) : undefined;
        const field = code && (guardianField ?? fieldOfCode[code]);
        // A field this form may not have: `applyRefusal` looks for it on the screen
        applyRefusal(form, { ...result, error }, field ? { [code]: field as FieldPath<Values> } : {});
    }

    const conflict: PersonConflict = {
        ...found,
        forget: (what) => setFound((now) => ({ ...now, [what]: undefined })),
        saveAnyway: form.handleSubmit((values) => save(values, true)),
        saving,
        close,
    };
    return { submit: form.handleSubmit((values) => save(values, false)), conflict };
}

/** The address of a Person open in People: over the list as it is filtered, when it is the page on the screen. */
export function usePersonHref(peoplePath: string) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const list = pathname === peoplePath ? searchParams : new URLSearchParams();
    return (person: string) => peopleHref(peoplePath, list, { person, tab: "data" });
}
