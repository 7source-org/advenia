import { personNotificationExportSchema } from "@/features/notifications/schemas";
import { swapKindSchema, swapRoleSchema, swapStatusSchema, swapVoidReasonSchema } from "@/features/swaps/schemas";
import type { useTranslations } from "next-intl";
import { z } from "zod";
import { unavailabilityRecordSchema } from "@/features/unavailability/schemas";
import { locales } from "@/i18n/config";
import { paginationQuery } from "@/lib/api/pagination";
import { NOTICE_SUMMARY_MAX_LENGTH } from "./constants";

export * from "./constants";

// Contract of the privacy feature: what a Church does with the personal data it keeps (removal, the Data protection
// contact and the Privacy notice, in this slice). Used by
// the service, the API routes, the UI and the OpenAPI documentation (safe to import in client components).

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

/**
 * Why a Link was removed, as `link.remove` records it: a Church administrator removed the Person, the person left the
 * Church, retention removed them, their login was deleted, or the Church was.
 */
export const REMOVAL_REASONS = ["administrator", "left", "retention", "accountDeletion", "churchDeletion"] as const;

export type RemovalReason = (typeof REMOVAL_REASONS)[number];

/** Removing a Person from a Church (`DELETE /churches/{id}/persons/{personId}`): their name typed, as a confirmation. */
export const removePersonSchema = (t: ValidationT) =>
    z.object({
        /** The Person's name, as the Church shows it (surrounding spaces ignored): `CONFIRMATION_MISMATCH` otherwise */
        confirmation: z.string().trim().min(1, t("required")),
    });

export type RemovePersonInput = z.infer<ReturnType<typeof removePersonSchema>>;

// ── Data protection contact ──────────────────────────────────────────────────

export const DATA_PROTECTION_CONTACT_NAME_MAX_LENGTH = 100;
const CONTACT_EMAIL_MAX_LENGTH = 254;
const CONTACT_PHONE_MAX_LENGTH = 40;

/**
 * Who answers the Church's people about their data (a person or a role), shown beside its Privacy notice. Public: the
 * Church shows it to anyone who reads the notice.
 */
export const dataProtectionContactSchema = z
    .object({
        /** A person or a role ("Secretaria da igreja") */
        name: z.string(),
        /** Lowercased */
        email: z.string(),
        /** E.164; null: none */
        phone: z.string().nullable(),
    })
    .meta({ id: "DataProtectionContact" });

export type DataProtectionContact = z.infer<typeof dataProtectionContactSchema>;

/**
 * Setting the Data protection contact: a name and an e-mail, plus an optional phone typed national (read as one of the
 * Church's country) or international, stored in E.164 (`PHONE_INVALID`). It replaces the whole contact and cuts no new
 * notice version: it shows at once wherever the contact appears.
 */
export const dataProtectionContactInputSchema = (t: ValidationT) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(1, t("required"))
            .max(DATA_PROTECTION_CONTACT_NAME_MAX_LENGTH, t("maxLength", { max: DATA_PROTECTION_CONTACT_NAME_MAX_LENGTH })),
        email: z
            .string()
            .trim()
            .pipe(z.email(t("emailInvalid")).max(CONTACT_EMAIL_MAX_LENGTH)),
        /** Blank or null: none */
        phone: z
            .string()
            .trim()
            .max(CONTACT_PHONE_MAX_LENGTH, t("maxLength", { max: CONTACT_PHONE_MAX_LENGTH }))
            .nullable()
            .optional(),
    });

export type DataProtectionContactInput = z.infer<ReturnType<typeof dataProtectionContactInputSchema>>;

// ── Privacy notice ───────────────────────────────────────────────────────────

/** At most about this many characters of text (markup aside) per language: `NOTICE_TOO_LONG` beyond it. */
export const NOTICE_TEXT_MAX_LENGTH = 20_000;
/** What a save may send per language before sanitising (markup included): a bound on the request, not the rule. */
const NOTICE_HTML_MAX_LENGTH = 200_000;
/** Initial retention period for a new Church, shared with the demo seed. */
export const DEFAULT_RETENTION_MONTHS = 24;
/** The notice's text per language, as sanitised HTML: the Church's default language and optional translations. */
/** An object with one optional text per shipped language, each checked by `text`. */
const perLocale = (text: z.ZodString) =>
    z.object(
        Object.fromEntries(locales.map((locale) => [locale, text.optional()])) as {
            [L in (typeof locales)[number]]: z.ZodOptional<z.ZodString>;
        },
    );

export const noticeTextsSchema = perLocale(z.string());

export type NoticeTexts = z.infer<typeof noticeTextsSchema>;

/** The one editable draft of a Church's Privacy notice: created from the ready text on first read. */
export const privacyNoticeDraftSchema = z.object({
    /** Sanitised HTML per language (`en`, `pt-BR`, `es-419`); the default language's is required to publish */
    texts: noticeTextsSchema,
    /** The Church's default language: every reader without a translation of their own sees it */
    defaultLanguage: z.enum(locales),
    /** The ready text last pulled into the default-language text (null: none) */
    readyText: z.object({ id: z.string(), version: z.number().int() }).nullable(),
    newerReadyTextAvailable: z.boolean(),
    retentionMismatch: z.object({ publishedMonths: z.number().int().nullable(), currentMonths: z.number().int().nullable() }).nullable(),
    /** The retention period (months; null: never) the ready text was filled in with */
    retentionMonths: z.number().int().nullable(),
    /** The number the next publication gets (1: nothing published yet) */
    nextVersion: z.number().int(),
    /** Its version, for `If-Match` (also the `ETag` header) */
    updatedAt: z.date(),
});

export type PrivacyNoticeDraft = z.infer<typeof privacyNoticeDraftSchema>;

/**
 * Saving the draft: the text of each language sent replaces it, a blank one drops that translation (the default
 * language's may be blank only until publishing: `NOTICE_TEXT_REQUIRED`); languages left out stay. Sanitised on the
 * server against the notice's allowlist.
 */
export const saveNoticeDraftSchema = (t: ValidationT) =>
    z.object({
        texts: perLocale(z.string().max(NOTICE_HTML_MAX_LENGTH, t("maxLength", { max: NOTICE_HTML_MAX_LENGTH }))),
    });

export type SaveNoticeDraftInput = z.infer<ReturnType<typeof saveNoticeDraftSchema>>;

/** Publishing the draft: a required "what changed" summary from version 2, ignored for version 1. */
export const publishNoticeSchema = (t: ValidationT) =>
    z.object({
        summary: z
            .string()
            .trim()
            .max(NOTICE_SUMMARY_MAX_LENGTH, t("maxLength", { max: NOTICE_SUMMARY_MAX_LENGTH }))
            .nullable()
            .optional(),
    });

export type PublishNoticeInput = z.infer<ReturnType<typeof publishNoticeSchema>>;

/** A published version of the notice: immutable, numbered 1, 2, 3… per Church. */
export const privacyNoticeVersionSchema = z.object({
    number: z.number().int(),
    publishedAt: z.date(),
    /** The login that published it (`name` null once that login is deleted) */
    publishedBy: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
    /** "What changed" (null: none, as for version 1) */
    summary: z.string().nullable(),
    /** Sanitised HTML per language */
    texts: noticeTextsSchema,
    /** The retention period (months; null: never) the text states, when `fromReadyText` */
    retentionMonths: z.number().int().nullable(),
    /** Whether the text came from the ready text */
    fromReadyText: z.boolean(),
});

export type PrivacyNoticeVersion = z.infer<typeof privacyNoticeVersionSchema>;

export const listNoticeVersionsQuery = paginationQuery;

export type ListNoticeVersionsQuery = z.infer<typeof listNoticeVersionsQuery>;

/** Public: the Church's current notice in the reader's language, with its Data protection contact. */
export const privacyNoticeSchema = z.object({
    church: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
    /** The current version's number */
    version: z.number().int(),
    publishedAt: z.date(),
    /** The language of `html`: the one asked for when the version has it, else the Church's default */
    language: z.enum(locales),
    /** Every language the version has */
    languages: z.array(z.enum(locales)),
    /** Sanitised HTML (`h2`, `h3`, `p`, `br`, `strong`, `em`, `ul`, `ol`, `li` and `a` with http, https or mailto) */
    html: z.string(),
    summary: z
        .string()
        .nullable()
        .describe(
            "What changed in this version, in the Church's own words: plain text, written once and not translated. `null` for version 1. It covers this version alone, not the ones before it",
        ),
    dataProtectionContact: dataProtectionContactSchema.nullable(),
});

export type PrivacyNotice = z.infer<typeof privacyNoticeSchema>;

/** `?language=`: the reader's language (absent or unknown: the Church's default). */
export const privacyNoticeQuery = z.object({ language: z.string().optional() });

/** A version's number in a path (`…/versions/{number}`). */
export const noticeVersionNumberSchema = z.coerce.number().int().min(1);

// Consent proof contains no token or request nonce.
export const CONSENT_STATES = ["notRequested", "pending", "expired", "given", "refused", "revoked"] as const;
export const consentSchema = z
    .object({
        state: z.enum(CONSENT_STATES),
        sentAt: z.date().nullable(),
        expiresAt: z.date().nullable(),
        date: z.date().nullable().optional(),
        version: z.number().int().nullable().optional(),
        language: z.enum(locales).nullable().optional(),
        givenBy: z.enum(["person", "guardian"]).nullable().optional(),
        channel: z.string().nullable().optional(),
    })
    .meta({ id: "Consent" });
export type Consent = z.infer<typeof consentSchema>;
export const consentPageSchema = z
    .object({
        minor: z.boolean(),
        person: z.object({ name: z.string() }),
        notice: privacyNoticeSchema,
        state: z.enum(CONSENT_STATES),
    })
    .meta({ id: "ConsentPage" });
export type ConsentPage = z.infer<typeof consentPageSchema>;
export const consentAnswerSchema = z.object({
    guardianConfirmed: z.boolean().optional(),
    language: z.enum(locales),
    version: z.number().int().positive(),
});
export type ConsentAnswer = z.infer<typeof consentAnswerSchema>;
export const consentGivenSchema = z.object({ manageToken: z.string().nullable() }).meta({ id: "ConsentGiven" });

export const consentLinkSchema = z.object({ url: z.url(), expiresAt: z.date() }).meta({ id: "ConsentLink" });
export const consentRequestsQueuedSchema = z.object({ count: z.number().int().nonnegative() }).meta({ id: "ConsentRequestsQueued" });
/** The bulk requests: to all who have no request that works, or again to those already asked. */
export const consentRecipientsQuery = z.object({ scope: z.enum(["all", "resend"]) });
export type ConsentRequestScope = z.infer<typeof consentRecipientsQuery>["scope"];
export const consentRecipientsSchema = z
    .object({
        count: z.number().int().nonnegative(),
        /** Stands for exactly these people, without naming them */
        digest: z.string(),
    })
    .meta({ id: "ConsentRecipients" });
export type ConsentRecipients = z.infer<typeof consentRecipientsSchema>;
/** The `digest` of the people shown to whoever confirmed: with any change since, nothing is sent. */
export const consentBulkRequestSchema = z.object({ expectedRecipients: z.string().min(1).optional() });

export const guardianSchema = z
    .object({ name: z.string(), phone: z.string().nullable(), email: z.email().nullable() })
    .meta({ id: "Guardian" });
export type Guardian = z.infer<typeof guardianSchema>;

/** The history names actors and changed fields, never the values they wrote. `source`: a login of the Instance the Church came from. */
export const personPrivacyHistorySchema = z.object({
    action: z.string(),
    date: z.date(),
    actor: z.object({ kind: z.enum(["you", "person", "source", "removed"]), name: z.string().nullable() }),
    fields: z.array(z.string()),
});
export type PersonPrivacyHistory = z.infer<typeof personPrivacyHistorySchema>;

const exportedServiceSchema = z.object({
    id: z.string(),
    name: z.string(),
    localDate: z.iso.date(),
    startTime: z.string(),
    endTime: z.string(),
    endsNextDay: z.boolean(),
    timeZone: z.string(),
    status: z.enum(["scheduled", "cancelled"]),
});

const exportedMinistrySchema = z.object({
    id: z.string(),
    name: z.string(),
});

const exportedPositionSchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
});

/** A published Assignment held by a Church about a Person, included in Church data views and exports. */
export const personAssignmentExportSchema = z.object({
    id: z.string(),
    scheduleId: z.string(),
    status: z.enum(["pending", "confirmed", "declined"]),
    respondedAt: z.date().nullable(),
    confirmationDeadline: z.iso.date().nullable(),
    service: exportedServiceSchema,
    ministry: exportedMinistrySchema,
    position: exportedPositionSchema,
});
export type PersonAssignmentExport = z.infer<typeof personAssignmentExportSchema>;

/** One Assignment involved in a Swap or Handover, as stored in a Church privacy export. */
export const personSwapAssignmentExportSchema = z.object({
    id: z.string(),
    scheduleId: z.string(),
    service: exportedServiceSchema,
    position: exportedPositionSchema,
});
export type PersonSwapAssignmentExport = z.infer<typeof personSwapAssignmentExportSchema>;

/** A Pending or historical Swap or Handover involving the Person in this Church, included in Church data views and exports. */
export const personSwapExportSchema = z.object({
    id: z.string(),
    kind: swapKindSchema,
    role: swapRoleSchema,
    status: swapStatusSchema,
    voidReason: swapVoidReasonSchema.nullable(),
    ministry: exportedMinistrySchema,
    requesterAssignment: personSwapAssignmentExportSchema,
    targetAssignment: personSwapAssignmentExportSchema.nullable(),
    /** Only the counterpart's display name (never contacts); null when removed or masked while awaiting Consent */
    counterpart: z.string().nullable(),
    /** True when the counterpart's Link is awaiting Consent while the Church requires Consent */
    counterpartAwaitingConsent: z.boolean(),
    /** Optional reason when present; null once erased on Removal of either party */
    reason: z.string().nullable(),
    createdAt: z.date(),
    resolvedAt: z.date().nullable(),
});
export type PersonSwapExport = z.infer<typeof personSwapExportSchema>;

/** One Church's complete data about a Person, shared by every export format. */
export const churchDataBlockSchema = z
    .object({
        personId: z.string(),
        church: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
        identity: z.object({
            name: z.string(),
            email: z.email().nullable(),
            phone: z.string().nullable(),
            birthDate: z.iso.date().nullable(),
            language: z.enum(locales).nullable(),
            photo: z.string().nullable(),
        }),
        link: z.object({
            churchOffice: z.string().nullable(),
            guest: z.boolean(),
            guestFrom: z.string().nullable(),
            active: z.boolean(),
            churchAdministrator: z.boolean(),
            minor: z.boolean(),
            deactivatedAt: z.date().nullable(),
            deactivationCause: z.enum(["administrator", "consentRefused", "consentRevoked"]).nullable(),
            linkedAt: z.date(),
            removalAt: z.date().nullable(),
        }),
        ministries: z.array(
            z.object({
                id: z.string(),
                name: z.string(),
                color: z.string(),
                serving: z.boolean(),
                leader: z.boolean(),
                /** When `serving` is true: true = any Position, false = limited to `positions`; null when not serving */
                allPositions: z.boolean().nullable(),
                /** Active selected explicit Position names when `serving` is true and `allPositions` is false */
                positions: z.array(z.string()),
            }),
        ),
        assignments: z.array(personAssignmentExportSchema),
        consent: consentSchema,
        guardian: guardianSchema.nullable(),
        invitation: z
            .object({
                state: z.enum(["pending", "expired", "declined"]),
                /** Both null: not sent yet */
                sentAt: z.date().nullable(),
                expiresAt: z.date().nullable(),
                asChurchAdministrator: z.boolean(),
            })
            .nullable(),
        notes: z.string().nullable(),
        history: z.array(personPrivacyHistorySchema),
        /** The Notifications the Church sent them in the last 90 days, with each channel's delivery */
        notifications: z.array(personNotificationExportSchema),
        /** The Unavailabilities this Church recorded for them, with reasons; never the person's own */
        unavailabilities: z.array(unavailabilityRecordSchema),
        /** Every Swap or Handover in this Church where the Person was requester or recipient (Pending and historical) */
        swaps: z.array(personSwapExportSchema),
        /** The WhatsApp authorizations this Link holds (Meta Cloud API), with the number each was given for */
        whatsAppAuthorizations: z.array(
            z.object({
                recipient: z.enum(["person", "guardian"]),
                phone: z.string(),
                grantedBy: z.enum(["person", "guardian", "administrator"]),
                authorizedAt: z.date(),
                /** Where a recorded authorization came from; null when given through Advenia */
                source: z.string().nullable(),
            }),
        ),
        /** The Person's use of the Church's assistant: acceptance and preferences, never their conversations */
        assistant: z
            .object({
                /** When they accepted it (null: not accepted, or revoked) */
                acceptedAt: z.date().nullable(),
                preferences: z.string().nullable(),
                optOut: z.boolean(),
            })
            .nullable(),
    })
    .meta({ id: "ChurchDataBlock" });
export type ChurchDataBlock = z.infer<typeof churchDataBlockSchema>;

/** Human-facing channel kinds; JSON proof retains the copier's Link id in the original channel. */
export function consentChannelKind(channel: string | null | undefined) {
    if (!channel) return null;
    if (channel.startsWith("link:")) return "link";
    return channel === "email" || channel === "whatsapp" || channel === "link" || channel === "invitation" || channel === "app"
        ? channel
        : "other";
}

/** The proof and both notices available to the holder of a private manage token. */
/** Where a minor's WhatsApp Notifications go, as their Guardian chose: neither, until they choose. */
export const whatsAppDestinationsSchema = z
    .object({
        /** The minor's own number */
        minor: z.boolean(),
        /** The Guardian's number */
        guardian: z.boolean(),
    })
    .meta({ id: "WhatsAppDestinations" });
export type WhatsAppDestinations = z.infer<typeof whatsAppDestinationsSchema>;
export const chooseWhatsAppDestinationsSchema = whatsAppDestinationsSchema.extend({ guardianConfirmed: z.boolean().optional() });
export type ChooseWhatsAppDestinations = z.infer<typeof chooseWhatsAppDestinationsSchema>;

export const whatsAppAuthorizationRecipientSchema = z.enum(["person", "guardian"]);
export const whatsAppAuthorizationSchema = z
    .object({
        /** Whether the Church sends WhatsApp through Meta Cloud API now, where delivery needs this authorization */
        required: z.boolean(),
        /** The numbers this Link may authorize: the Person's own, and for a minor also the Guardian's */
        destinations: z.array(
            z.object({
                recipient: whatsAppAuthorizationRecipientSchema,
                /** The last digits of the current number; null when there is no WhatsApp number to authorize */
                numberEnding: z.string().nullable(),
                /** Authorized for this Link and the current number (another number needs a new authorization) */
                authorized: z.boolean(),
                authorizedAt: z.iso.datetime().nullable(),
                grantedBy: z.enum(["person", "guardian", "administrator"]).nullable(),
            }),
        ),
    })
    .meta({ id: "WhatsAppAuthorization" });
export type WhatsAppAuthorization = z.infer<typeof whatsAppAuthorizationSchema>;
export const personWhatsAppAuthorizationSchema = whatsAppAuthorizationSchema
    .extend({
        /** Whether a Church administrator may record an earlier authorization now (Require consent is off) */
        recordable: z.boolean(),
    })
    .meta({ id: "PersonWhatsAppAuthorization" });
export type PersonWhatsAppAuthorization = z.infer<typeof personWhatsAppAuthorizationSchema>;
export const authorizeWhatsAppSchema = z
    .strictObject({
        recipient: whatsAppAuthorizationRecipientSchema,
        /** true authorizes the current number for this Link; false withdraws it */
        authorized: z.boolean(),
        /** Required for a minor: the holder confirms they are the Guardian */
        guardianConfirmed: z.boolean().optional(),
    })
    .meta({ id: "AuthorizeWhatsApp" });
export type AuthorizeWhatsApp = z.infer<typeof authorizeWhatsAppSchema>;
export const recordWhatsAppAuthorizationSchema = (t: ValidationT) =>
    z
        .strictObject({
            recipient: whatsAppAuthorizationRecipientSchema,
            /** The day the authorization was obtained, never in the future */
            authorizedAt: z.iso
                .date(t("dateInvalid"))
                .refine((value) => !value.startsWith("0000") && value <= new Date().toISOString().slice(0, 10), t("dateInvalid")),
            /** How it was obtained (a signed form, a message...): free text the Church keeps as proof */
            source: z
                .string()
                .trim()
                .min(1, t("required"))
                .max(200, t("maxLength", { max: 200 })),
        })
        .meta({ id: "RecordWhatsAppAuthorization" });
export type RecordWhatsAppAuthorization = z.infer<ReturnType<typeof recordWhatsAppAuthorizationSchema>>;

export const consentManagementSchema = z
    .object({
        person: z.object({ name: z.string() }),
        consent: consentSchema,
        notice: privacyNoticeSchema,
        consentedNotice: privacyNoticeSchema,
        /** A minor's WhatsApp destinations, chosen by their Guardian; null for an adult */
        whatsAppDestinations: whatsAppDestinationsSchema.nullable(),
    })
    .meta({ id: "ConsentManagement" });
export type ConsentManagement = z.infer<typeof consentManagementSchema>;

export const myChurchSchema = z
    .object({
        church: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
        active: z.boolean(),
        minor: z.boolean(),
        consent: consentSchema,
    })
    .meta({ id: "MyChurch" });
export type MyChurch = z.infer<typeof myChurchSchema>;
export const myChurchDetailsSchema = z
    .object({
        data: churchDataBlockSchema,
        actions: z.object({ answerConsent: z.boolean(), revokeConsent: z.boolean(), leave: z.boolean() }),
        notice: privacyNoticeSchema.nullable(),
        consentedNotice: privacyNoticeSchema.nullable(),
    })
    .meta({ id: "MyChurchDetails" });
export type MyChurchDetails = z.infer<typeof myChurchDetailsSchema>;

/** Allowed inactive-Link retention periods, in months; null means never. */
export const RETENTION_MONTHS = [6, 12, 24, 36, 60] as const;
export const retentionMonthsSchema = z.union([z.literal(RETENTION_MONTHS), z.null()]);
export const retentionPreviewParameterSchema = z.enum([...RETENTION_MONTHS.map(String), "never"]);
export const retentionWarningReceiptSchema = z.object({
    churchId: z.string().min(1),
    warningId: z.string().min(1),
    recipientId: z.string().min(1),
});
export type RetentionWarningReceipt = z.infer<typeof retentionWarningReceiptSchema>;
export const retentionPreviewQuery = z.object({
    months: z.preprocess(
        (value) => (value === "never" || value === "null" ? null : typeof value === "string" && value.trim() ? Number(value) : value),
        retentionMonthsSchema,
    ),
});
export const retentionPreviewSchema = z
    .object({ count: z.number().int().nonnegative(), removalDate: z.date().nullable() })
    .meta({ id: "RetentionPreview" });
export type RetentionPreview = z.infer<typeof retentionPreviewSchema>;
