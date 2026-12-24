import { privacyNoticeSchema, consentAnswerSchema, consentSchema, guardianSchema } from "@/features/privacy/schemas";
import type { useTranslations } from "next-intl";
import { z } from "zod";
import { type Locale, locales } from "@/i18n/config";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import { newPassword } from "@/lib/auth/schemas";
import { MINISTRY_COLORS } from "@/features/ministries/schemas";
import { PERSON_FILTERS, PERSON_NAME_MAX_LENGTH, type PersonFilter } from "./constants";

// Contract of the persons feature (ADR 0005): a Person is kept once per Instance, with or without a Login, and a Link
// ties it to one Church. Used by the service, the API routes, the UI and the OpenAPI documentation (safe to import in
// client components).

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

export { PERSON_FILTERS, PERSON_NAME_MAX_LENGTH, type PersonFilter };
export const CHURCH_OFFICE_MAX_LENGTH = 100;
export const PERSON_NOTES_MAX_LENGTH = 1000;
export const GUEST_FROM_MAX_LENGTH = 100;

/** How long an Invitation's link lasts. */
export const INVITATION_DAYS = 7;

/** Where an Invitation stands: waiting for the person, past its expiry, or turned down. */
export const INVITATION_STATES = ["pending", "expired", "declined"] as const;

export type InvitationState = (typeof INVITATION_STATES)[number];

/** A Person's Invitation to a login, as the Church's administrators see it. */
export const personInvitationSchema = z
    .object({
        /** `expired` is derived from `expiresAt`; a declined Invitation stays declined until resent */
        state: z.enum(INVITATION_STATES),
        /** When it was last sent (a resend moves it); null = not sent yet (brought by a Church import): no link to accept */
        sentAt: z.date().nullable(),
        /** When its link stops working; null = not sent yet */
        expiresAt: z.date().nullable(),
        /** Accepting makes the person one of the Church's administrators */
        asChurchAdministrator: z.boolean(),
    })
    .meta({ id: "PersonInvitation" });

export type PersonInvitation = z.infer<typeof personInvitationSchema>;

/** How many Invitations brought by a Church import are still to be sent. */
export const unsentInvitationsSchema = z.object({ count: z.number().int().nonnegative() }).meta({ id: "UnsentInvitations" });

export type UnsentInvitations = z.infer<typeof unsentInvitationsSchema>;

/**
 * Why a Link was deactivated: by one of the Church's administrators, or by the person (or their Guardian) refusing or
 * revoking consent.
 */
export const DEACTIVATION_CAUSES = ["administrator", "consentRefused", "consentRevoked"] as const;

export type DeactivationCause = (typeof DEACTIVATION_CAUSES)[number];

/** A Ministry a Person serves in or leads (leading does not imply serving). */
export const personMinistrySchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The Ministry's palette key, for its chip */
    color: z.enum(MINISTRY_COLORS),
    /** Whether the Person serves in it */
    serving: z.boolean(),
    /** Whether the Person leads it */
    leader: z.boolean(),
});

export type PersonMinistry = z.infer<typeof personMinistrySchema>;

/** A Person as one Church sees it: the effective identity plus its Link in that Church. */
export { guardianSchema, type Guardian } from "@/features/privacy/schemas";

export const personSchema = z.object({
    minor: z.boolean(),
    guardian: guardianSchema.nullable().optional(),
    consent: consentSchema.optional(),
    /** The Person's id (`personId`): how every Church-scoped contract refers to people, with or without a login */
    id: z.string(),
    name: z.string(),
    /** Picture URL; null = none (initials stand in) */
    photo: z.string().nullable(),
    /** Free text (elder, deaconess...) that grants nothing; null = none */
    churchOffice: z.string().nullable(),
    /** A Guest: someone from another church or place */
    guest: z.boolean(),
    /** Where a Guest comes from; null unless `guest` (and even then optional) */
    guestFrom: z.string().nullable(),
    /** false = deactivated in this Church */
    active: z.boolean(),
    // Omitted (never null) for a reader who may not read them
    /** E.164; null = none */
    phone: z.string().nullable().optional(),
    email: z.email().nullable().optional(),
    /** Language of the messages sent to them; null = the Church's default language (follows it) */
    language: z.enum(locales).nullable().optional(),
    /** Calendar date (YYYY-MM-DD); null = not given */
    birthDate: z.iso.date().nullable().optional(),
    /** Whether the Person has a login (then name, e-mail, photo, language and reminders are theirs to keep) */
    hasLogin: z.boolean().optional(),
    /** false = reminders turned off (essential Notifications still arrive) */
    receiveReminders: z.boolean().optional(),
    /** Whether the Person is one of the Church's administrators */
    churchAdministrator: z.boolean().optional(),
    /** When the Person's login last used this Church; null = never, or no login */
    lastUsedAt: z.date().nullable().optional(),
    /** When the Person was deactivated in this Church; null while active (reactivating clears it) */
    deactivatedAt: z.date().nullable().optional(),
    removalDate: z.date().nullable().optional(),
    /** Why: `administrator`, `consentRefused` or `consentRevoked`; null while active */
    deactivationCause: z.enum(DEACTIVATION_CAUSES).nullable().optional(),
    /** The Person's Invitation to a login; null = none (and always null once there is a login) */
    invitation: personInvitationSchema.nullable().optional(),
    /** Private to the Church's administrators (the person can see them); null = none */
    notes: z.string().nullable().optional(),
    /** The Ministries they serve in or lead, by name */
    ministries: z.array(personMinistrySchema),
    /**
     * How many Unavailabilities hold for the Person in this Church (the Church's, and their own while the Link is
     * active); omitted for a reader who may not see them
     */
    unavailabilityCount: z.number().int().optional(),
    /** When the Person was tied to the Church */
    createdAt: z.date(),
    /** Version of the Person and its Link in this Church — send it back in If-Match */
    updatedAt: z.date(),
});

export type Person = z.infer<typeof personSchema>;

const personSearch = z.string().trim().min(1).max(100).optional();

export const listPersonsQuery = paginationQuery.extend({
    /** Case-insensitive match on the name (never the e-mail or the phone) */
    search: personSearch,
    filter: z.enum(PERSON_FILTERS).default("active"),
    /** Only who serves in or leads this Ministry */
    ministryId: z.string().trim().min(1).optional(),
    sort: sortQuery(["name", "createdAt"], "name:asc"),
});

export type ListPersonsQuery = z.infer<typeof listPersonsQuery>;

export const personCountsQuery = z.object({ search: personSearch, ministryId: listPersonsQuery.shape.ministryId });

export type PersonCountsQuery = z.infer<typeof personCountsQuery>;

/**
 * How many people each filter of the list shows for a search: only the filters the reader may use (no `invitation` for
 * a Ministry leader).
 */
export const personCountsSchema = z.object({
    ...(Object.fromEntries(PERSON_FILTERS.map((filter) => [filter, z.number().int()])) as {
        [F in Exclude<PersonFilter, "invitation">]: z.ZodNumber;
    }),
    invitation: z.number().int().optional(),
});

export type PersonCounts = z.infer<typeof personCountsSchema>;

export const PERSON_PHONE_MAX_LENGTH = 40;
export const EMAIL_MAX_LENGTH = 254;

const text = (t: ValidationT, max: number) => z.string().trim().max(max, t("maxLength", { max }));
const optionalText = (t: ValidationT, max: number) => text(t, max).optional();
/** Surrounding spaces ignored */
const email = (t: ValidationT) =>
    z
        .string()
        .trim()
        .pipe(z.email(t("emailInvalid")).max(EMAIL_MAX_LENGTH));

/**
 * Registering a Person: a name and at least one contact (phone or e-mail; checked by the service, `CONTACT_REQUIRED`).
 * The phone may be typed national (read as one of the Church's country) or international; it is stored in E.164.
 */
export const registerPersonSchema = (t: ValidationT) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(1, t("personNameRequired"))
            .max(PERSON_NAME_MAX_LENGTH, t("maxLength", { max: PERSON_NAME_MAX_LENGTH })),
        guardian: z
            .object({
                name: text(t, PERSON_NAME_MAX_LENGTH).min(1, t("guardianNameRequired")),
                phone: optionalText(t, PERSON_PHONE_MAX_LENGTH).nullable(),
                email: email(t).nullable().optional(),
            })
            .nullable()
            .optional(),
        phone: optionalText(t, PERSON_PHONE_MAX_LENGTH),
        email: email(t).optional(),
        /** Calendar date (YYYY-MM-DD): not in the future nor more than 120 years ago */
        birthDate: z.iso.date(t("dateInvalid")).optional(),
        /** Language of the messages sent to them; null or absent = the Church's (follows it) */
        language: z.enum(locales).nullable().optional(),
        guest: z.boolean().optional(),
        /** Kept only with `guest` */
        guestFrom: optionalText(t, GUEST_FROM_MAX_LENGTH),
        churchOffice: optionalText(t, CHURCH_OFFICE_MAX_LENGTH),
        /** Read only by the Church's administrators; the person can see them */
        notes: optionalText(t, PERSON_NOTES_MAX_LENGTH),
        /**
         * The photo: an upload of the caller's (`POST /api/v1/uploads`), PNG, JPEG or WebP up to 2 MB, used up by this
         * request
         */
        photoUploadId: z.string().min(1).optional(),
        /** Register even though another Person of the Church has this phone (`POSSIBLE_DUPLICATE`) */
        confirmDuplicate: z.boolean().optional(),
        /** The Ministries they serve in (each one of the Church's, `MINISTRY_NOT_FOUND`); repeats count once */
        ministryIds: z.array(z.string().trim().min(1)).max(100).optional(),
        /** Also invite them to a login (the Church's administrators; needs an e-mail, `EMAIL_REQUIRED`) */
        invite: z.boolean().optional(),
        /** With `invite`: accepting makes them one of the Church's administrators */
        inviteAsChurchAdministrator: z.boolean().optional(),
    });

export type RegisterPersonInput = z.infer<ReturnType<typeof registerPersonSchema>>;

/**
 * Editing a Person (`PATCH`): only the fields sent change, and null clears one. Every edit keeps a phone or an e-mail
 * (`CONTACT_REQUIRED`). Of a Person with a login only the Link fields (church office, notes, `guest`, `guestFrom`) may
 * be sent: name, contacts, birth date, language and reminders are the person's own (`PERSON_HAS_LOGIN`).
 */
export const updatePersonSchema = (t: ValidationT) => {
    const shape = registerPersonSchema(t).shape;
    return z.object({
        guardian: shape.guardian,
        name: shape.name.optional(),
        phone: shape.phone.nullable(),
        email: shape.email.nullable(),
        birthDate: shape.birthDate.nullable(),
        language: shape.language,
        /** false turns the Person's reminders off (essential Notifications still arrive); only without a login */
        receiveReminders: z.boolean().optional(),
        /** Turning it off clears `guestFrom` */
        guest: shape.guest,
        /** Kept only with `guest` */
        guestFrom: shape.guestFrom.nullable(),
        churchOffice: shape.churchOffice.nullable(),
        /** Read only by the Church's administrators; the person can see them */
        notes: shape.notes.nullable(),
        /** A new photo (an upload, as when registering); null clears it */
        photoUploadId: shape.photoUploadId.nullable(),
        /** Save even though another Person of the Church has the new phone (`POSSIBLE_DUPLICATE`) */
        confirmDuplicate: shape.confirmDuplicate,
        /**
         * false deactivates the Person in this Church (reversible): their Church administrator role and every Ministry
         * leadership end, the rest is kept; true reactivates them, restoring no role nor leadership
         */
        active: z.boolean().optional(),
        /**
         * Make a Person with a login one of the Church's administrators, or remove the role. The Church always keeps an
         * active administrator (`LAST_CHURCH_ADMINISTRATOR`). The Instance administrator names themselves by sending
         * `true` alone on their own Person, even in a Church they aren't linked to
         */
        churchAdministrator: z.boolean().optional(),
    });
};

export type UpdatePersonInput = z.infer<ReturnType<typeof updatePersonSchema>>;

/** Sending (or resending) a Person's Invitation to a login. */
export const sendInvitationSchema = z.object({
    /** Accepting makes them one of the Church's administrators */
    asChurchAdministrator: z.boolean().default(false),
});

export type SendInvitationInput = z.input<typeof sendInvitationSchema>;

/** What an Invitation's link shows its holder (`GET /invitations/{token}`): enough to know it is genuine. */
export const invitationDetailsSchema = z
    .object({
        churchName: z.string(),
        notice: privacyNoticeSchema.nullable(),
        minor: z.boolean(),
        /** Who sent it last; null once that Person is gone */
        inviterName: z.string().nullable(),
        /** The invitee as the Church registered them */
        name: z.string(),
        email: z.email(),
        /** The e-mail already has a login: accepting needs that login's session */
        hasLogin: z.boolean(),
        expiresAt: z.date(),
    })
    .meta({ id: "InvitationDetails" });

export type InvitationDetails = z.infer<typeof invitationDetailsSchema>;

/** Accepting an Invitation: the password of the login it creates (required when the e-mail has no login). */
export const acceptInvitationSchema = (t: ValidationT) =>
    z.object({
        password: newPassword(t).optional(),
        consent: consentAnswerSchema.optional(),
    });

export type AcceptInvitationInput = z.infer<ReturnType<typeof acceptInvitationSchema>>;

/** An accepted Invitation: the session it opened, as Better Auth's sign-in answers, and the Church to land on. */
export const invitationAcceptanceSchema = z
    .object({
        /** The session token (also set as the session cookie for browsers): a native app sends it as its session. Null when
         * an existing login accepted: its own session stays */
        token: z.string().nullable(),
        personId: z.string(),
        user: z.object({ id: z.string(), name: z.string(), email: z.email() }),
        church: z.object({ id: z.string(), slug: z.string() }),
    })
    .meta({ id: "InvitationAcceptance" });

export type InvitationAcceptance = z.infer<typeof invitationAcceptanceSchema>;

/** A Person's standing in the Church: active or not, Church administrator or not (the Privacy and Access tabs). */
export type PersonStandingInput = Pick<UpdatePersonInput, "active" | "churchAdministrator">;

/** `details` of a `409 EMAIL_TAKEN`: who in the Church already has the e-mail. */
export type EmailTakenDetails = {
    name: string;
    /** Their Link is inactive: reactivate them instead of registering again */
    inactive: boolean;
    /** Only for a reader who may reactivate them */
    personId?: string;
};

/** `details` of a `409 POSSIBLE_DUPLICATE`: who in the Church already has the phone (names only). */
export type PossibleDuplicateDetails = { names: string[] };

/**
 * A Person's effective identity: name, e-mail, photo, language and time zone come from the login when there is one,
 * otherwise from the Person; phone and birth date always from the Person. Nothing is copied between the two tables.
 */
export type EffectiveIdentity = {
    personId: string;
    /** The login (Better Auth user) id; null for a Person without a login */
    userId: string | null;
    name: string;
    email: string | null;
    /** Picture URL (the login's avatar); null = none */
    photo: string | null;
    /**
     * Version of the stored photo a Church serves (the login's avatar or the Person's own), new with every photo; null =
     * none stored here (a social sign-in's picture lives at its own URL, in `photo`)
     */
    photoVersion: string | null;
    /** null = the Church's default language */
    language: Locale | null;
    /** false = no reminders (essential Notifications still arrive) */
    receiveReminders: boolean;
    receiveEmail: boolean;
    receiveWhatsApp: boolean | null;
    /** Only a login has one: a Person without a login takes the Church's */
    timeZone: string | null;
    /** E.164 */
    phone: string | null;
    birthDate: Date | null;
};

/** What `GET /api/v1/me` adds about the caller's own Person. */
export const myPersonSchema = z.object({
    /** The caller's Person: how every Church-scoped contract refers to them */
    personId: z.string(),
    /** E.164; null = none */
    phone: z.string().nullable(),
    /** Calendar date (YYYY-MM-DD); null = not given */
    birthDate: z.iso.date().nullable(),
});

export type MyPerson = z.infer<typeof myPersonSchema>;

/**
 * A person with a login keeping their own identity (`PATCH /api/v1/me`): only the fields sent change, null clears one.
 * Seen at once in every Church where they have a Link; no administrator approves or is told.
 */
export const updateProfileSchema = (t: ValidationT) => {
    const shape = registerPersonSchema(t).shape;
    return z.object({
        name: shape.name.optional(),
        /**
         * Typed national (read as one of the country of the Church they used last) or international; stored in E.164.
         * null clears it: a login always has its e-mail
         */
        phone: shape.phone.nullable(),
        /** Calendar date (YYYY-MM-DD): not in the future nor more than 120 years ago; null clears it */
        birthDate: shape.birthDate.nullable(),
    });
};

export type UpdateProfileInput = z.infer<ReturnType<typeof updateProfileSchema>>;

/** The Profile card's own identity: what `GET /api/v1/me` shows, plus the country its phone input starts at. */
export type MyProfile = MyPerson & {
    name: string;
    email: string;
    image: string | null;
    /** The country of the Church used last (ISO 3166-1 alpha-2); null without a Link: phones typed international */
    phoneCountry: string | null;
};

/** The Profile form: every text field a string (empty = none), turned into the contract by `toUpdateProfileInput`. */
export const profileFormSchema = (t: ValidationT) => {
    const shape = registerPersonSchema(t).shape;
    return z.object({
        name: shape.name,
        phone: z.string(),
        birthDate: z.union([z.literal(""), z.iso.date(t("dateInvalid"))]),
    });
};

export type ProfileFormValues = z.infer<ReturnType<typeof profileFormSchema>>;

export const toUpdateProfileInput = (values: ProfileFormValues): UpdateProfileInput => ({
    name: values.name,
    phone: values.phone.trim() || null,
    birthDate: values.birthDate || null,
});

/**
 * Changing one's own e-mail (`POST /api/v1/me/email`, a signed-in session only): the old address confirms, then the
 * new one verifies, and only then it changes. The answer is the same whether or not another account has the address.
 */
export const emailChangeSchema = (t: ValidationT) => z.object({ email: email(t) });

export type EmailChangeInput = z.infer<ReturnType<typeof emailChangeSchema>>;

/** Data of `person.removed`: ids only, as the Person is gone (not found from then on). */
export const personRemovedSchema = z.object({ personId: z.string(), churchId: z.string() });

export type PersonRemoved = z.infer<typeof personRemovedSchema>;

/** `details` of the `409 LAST_CHURCH_ADMINISTRATOR` refusing to delete a login: the Churches it alone administers. */
export type LastChurchAdministratorDetails = { churches: string[] };

/** `details` of the `409 EMAIL_TAKEN` of an e-mail change: the Church where another Person has it (never who). */
export type EmailChangeTakenDetails = { church: string };

type GuardianFormValues = { minor: boolean; guardianName: string; guardianPhone: string; guardianEmail: string };

/** Turning the mark off clears every Guardian field in both registration and editing. */
const guardianFromForm = (values: GuardianFormValues) =>
    values.minor
        ? { name: values.guardianName.trim(), phone: values.guardianPhone.trim() || null, email: values.guardianEmail.trim() || null }
        : null;

/** The API's field paths mapped to the shared form's controls. */
export const guardianFormField = (field: unknown) =>
    field === "guardian.name"
        ? "guardianName"
        : field === "guardian.phone"
          ? "guardianPhone"
          : field === "guardian.email"
            ? "guardianEmail"
            : undefined;

/** What the forms of a Person share: what the Church keeps about them, every text field a string (empty = not given). */
const churchFields = (t: ValidationT) => ({
    minor: z.boolean(),
    guardianName: z.string(),
    guardianPhone: z.string(),
    guardianEmail: z.string(),
    guest: z.boolean(),
    guestFrom: text(t, GUEST_FROM_MAX_LENGTH),
    churchOffice: text(t, CHURCH_OFFICE_MAX_LENGTH),
    notes: text(t, PERSON_NOTES_MAX_LENGTH),
});

/** Identity and contacts, which a Person with a login keeps by themselves. */
const identityFields = (t: ValidationT) => ({
    /** Kept, cleared, or a new upload with its picture on the screen */
    photo: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("keep") }),
        z.object({ kind: z.literal("new"), uploadId: z.string(), preview: z.string() }),
        z.object({ kind: z.literal("clear") }),
    ]),
    name: registerPersonSchema(t).shape.name,
    phone: z.string(),
    email: z.union([z.literal(""), email(t)]),
    birthDate: z.union([z.literal(""), z.iso.date(t("dateInvalid"))]),
    /** "" = the Church's */
    language: z.union([z.literal(""), z.enum(locales)]),
});

/** A minor's Guardian is checked as the contract does, each error on its field. */
const checkGuardian = (t: ValidationT) => (values: GuardianFormValues, ctx: z.RefinementCtx) => {
    if (!values.minor) return;
    const parsed = registerPersonSchema(t).shape.guardian.unwrap().unwrap().safeParse(guardianFromForm(values));
    for (const issue of parsed.error?.issues ?? []) {
        ctx.addIssue({
            code: "custom",
            message: issue.message,
            path: [guardianFormField(`guardian.${String(issue.path[0])}`) ?? "guardianName"],
        });
    }
};

/** Registering a Person, turned into the contract by `toRegisterPersonInput`. */
export const registerPersonFormSchema = (t: ValidationT) =>
    z
        .object({
            ...identityFields(t),
            ...churchFields(t),
            /** The Ministries they serve in */
            ministryIds: z.array(z.string()),
            /** Invite them to a login too */
            invite: z.boolean(),
            inviteAsChurchAdministrator: z.boolean(),
        })
        .superRefine(checkGuardian(t));

/** Editing a Person without a login, turned into the contract by `toUpdatePersonInput`. */
export const editPersonFormSchema = (t: ValidationT) =>
    z.object({ ...identityFields(t), ...churchFields(t), receiveReminders: z.boolean() }).superRefine(checkGuardian(t));

/** Editing a Person with a login: only what the Church keeps, turned into the contract by `toUpdateLoginPersonInput`. */
export const editLoginPersonFormSchema = (t: ValidationT) => z.object(churchFields(t)).superRefine(checkGuardian(t));

export type RegisterPersonFormValues = z.infer<ReturnType<typeof registerPersonFormSchema>>;
export type EditPersonFormValues = z.infer<ReturnType<typeof editPersonFormSchema>>;
/** What every form of a Person holds */
export type PersonChurchFormValues = z.infer<ReturnType<typeof editLoginPersonFormSchema>>;
/** What the forms of a Person without a login hold */
export type PersonIdentityFormValues = Omit<EditPersonFormValues, "receiveReminders">;
export type PhotoChoice = PersonIdentityFormValues["photo"];

const given = (value: string) => value.trim() || undefined;

export const toRegisterPersonInput = (values: RegisterPersonFormValues, confirmDuplicate = false): RegisterPersonInput => ({
    name: values.name,
    phone: given(values.phone),
    email: given(values.email),
    birthDate: given(values.birthDate),
    language: values.language || null,
    guardian: guardianFromForm(values),
    guest: values.guest,
    guestFrom: values.guest ? given(values.guestFrom) : undefined,
    churchOffice: given(values.churchOffice),
    notes: given(values.notes),
    ...(values.photo.kind === "new" && { photoUploadId: values.photo.uploadId }),
    ...(values.ministryIds.length > 0 && { ministryIds: values.ministryIds }),
    ...(confirmDuplicate && { confirmDuplicate }),
    ...(values.invite && { invite: true, inviteAsChurchAdministrator: values.inviteAsChurchAdministrator }),
});

/** The text of a field as the contract's edit takes it: empty clears it. */
const orNull = (value: string) => value.trim() || null;

/** The edit of a Person with a login as a `PATCH`: name and contacts are their own, so only the Link's fields are sent. */
export const toUpdateLoginPersonInput = (
    values: PersonChurchFormValues,
    { canWriteNotes }: { canWriteNotes: boolean },
): UpdatePersonInput => ({
    guardian: guardianFromForm(values),
    guest: values.guest,
    guestFrom: values.guest ? orNull(values.guestFrom) : null,
    churchOffice: orNull(values.churchOffice),
    ...(canWriteNotes && { notes: orNull(values.notes) }),
});

/** The edit of a Person without a login as a `PATCH`: every field the editor may change, empty ones cleared. */
export const toUpdatePersonInput = (
    values: EditPersonFormValues,
    { canWriteNotes, confirmDuplicate = false }: { canWriteNotes: boolean; confirmDuplicate?: boolean },
): UpdatePersonInput => ({
    ...toUpdateLoginPersonInput(values, { canWriteNotes }),
    name: values.name,
    phone: orNull(values.phone),
    email: orNull(values.email),
    birthDate: orNull(values.birthDate),
    language: values.language || null,
    receiveReminders: values.receiveReminders,
    ...(values.photo.kind === "new" && { photoUploadId: values.photo.uploadId }),
    ...(values.photo.kind === "clear" && { photoUploadId: null }),
    ...(confirmDuplicate && { confirmDuplicate }),
});
