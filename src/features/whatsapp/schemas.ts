import { z } from "zod";
import { locales } from "@/i18n/config";

export const whatsAppProviderSchema = z.enum(["off", "evolution", "meta"]);
export const whatsAppStatusSchema = z.enum(["off", "awaitingConnection", "connected", "unavailable"]);

export const whatsAppSummarySchema = z
    .object({
        provider: whatsAppProviderSchema,
        status: whatsAppStatusSchema,
    })
    .meta({ id: "WhatsAppSummary" });

export const churchWhatsAppSettingsSchema = whatsAppSummarySchema
    .extend({
        choices: z.array(whatsAppProviderSchema),
        qr: z.string().nullable(),
        connectionProblem: z.literal("disconnected").nullable(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "ChurchWhatsAppSettings" });

export const evolutionSettingsSchema = z
    .object({
        enabled: z.boolean(),
        serverUrl: z.string().nullable(),
        hasApiKey: z.boolean(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "EvolutionSettings" });

export const updateEvolutionSettingsSchema = z
    .strictObject({
        enabled: z.boolean().optional(),
        serverUrl: z
            .url({ protocol: /^https?$/ })
            .trim()
            .max(2048)
            .refine((value) => {
                if (!URL.canParse(value)) return false;
                const { username, password, search, hash } = new URL(value);
                return !username && !password && !search && !hash;
            })
            .nullable()
            .optional(),
        apiKey: z.string().trim().min(1).max(4096).nullable().optional(),
    })
    .meta({ id: "UpdateEvolutionSettings" });

export const metaSettingsSchema = z
    .object({
        enabled: z.boolean(),
        businessAccountId: z.string().nullable(),
        phoneNumberId: z.string().nullable(),
        /** The shared sender number as Meta displays it, read when the credentials were last checked */
        displayPhoneNumber: z.string().nullable(),
        hasAccessToken: z.boolean(),
        hasAppSecret: z.boolean(),
        hasVerifyToken: z.boolean(),
        /** Where Meta delivers template and message events for this Instance */
        webhookUrl: z.url(),
        /**
         * Since when Meta refuses the shared credentials or account: Churches using Meta show Unavailable until working
         * credentials are saved again (null: no incident)
         */
        incidentAt: z.iso.datetime().nullable(),
        updatedAt: z.iso.datetime(),
    })
    .meta({ id: "MetaSettings" });

const metaId = z
    .string()
    .trim()
    .regex(/^\d{1,40}$/);
const metaSecret = z.string().trim().min(1).max(4096);

export const updateMetaSettingsSchema = z
    .strictObject({
        enabled: z.boolean().optional(),
        businessAccountId: metaId.nullable().optional(),
        phoneNumberId: metaId.nullable().optional(),
        accessToken: metaSecret.nullable().optional(),
        appSecret: metaSecret.nullable().optional(),
        verifyToken: metaSecret.nullable().optional(),
    })
    .meta({ id: "UpdateMetaSettings" });

export const metaTemplateNameSchema = z.enum(["assignments", "reminder", "consent_request", "consent_recorded", "assistant_result"]);

/**
 * notSubmitted: never submitted. pending | approved | rejected | paused | disabled: Meta's review of the latest
 * submission. A variant is sendable only when approved as Utility and, with a link, for the current public origin.
 */
export const metaTemplateStatusSchema = z.enum(["notSubmitted", "pending", "approved", "rejected", "paused", "disabled"]);
/** Why a variant cannot be sent: Meta's status, a Marketing classification or a public origin change */
export const metaTemplateReasonSchema = z.enum(["notSubmitted", "pending", "rejected", "paused", "disabled", "marketing", "originChanged"]);

export const metaTemplateVariantSchema = z
    .object({
        name: metaTemplateNameSchema,
        locale: z.enum(locales),
        /** Meta's language code for the locale (es-419 is sent as es) */
        metaLanguage: z.string(),
        /** Whether the variant has a URL button to this Instance */
        link: z.boolean(),
        status: metaTemplateStatusSchema,
        category: z.string().nullable(),
        sendable: z.boolean(),
        reason: metaTemplateReasonSchema.nullable(),
        /** Meta's own explanation of a rejection, pause or disabling, when it gave one */
        providerReason: z.string().nullable(),
        /** Whether the Instance administrator can submit it now */
        submittable: z.boolean(),
        submittedAt: z.iso.datetime().nullable(),
    })
    .meta({ id: "MetaTemplateVariant" });

export const metaTemplateCatalogueSchema = z
    .object({
        /** The public origin new variants with a link are submitted for; null when it is not HTTPS */
        origin: z.string().nullable(),
        /** Whether the business account and access token are saved, so variants can be submitted */
        canSubmit: z.boolean(),
        /** Every shipped variant, by template and language: a fixed, bounded catalogue */
        variants: z.array(metaTemplateVariantSchema),
    })
    .meta({ id: "MetaTemplateCatalogue" });

export const metaTemplateVariantParamsSchema = z.object({ name: metaTemplateNameSchema, locale: z.enum(locales) });

export type UpdateMetaSettings = z.infer<typeof updateMetaSettingsSchema>;
export type MetaTemplateVariant = z.infer<typeof metaTemplateVariantSchema>;

export const updateChurchWhatsAppSettingsSchema = z
    .strictObject({
        provider: whatsAppProviderSchema,
    })
    .meta({ id: "UpdateChurchWhatsAppSettings" });

export type WhatsAppSummary = z.infer<typeof whatsAppSummarySchema>;
export type UpdateEvolutionSettings = z.infer<typeof updateEvolutionSettingsSchema>;
export type UpdateChurchWhatsAppSettings = z.infer<typeof updateChurchWhatsAppSettingsSchema>;

export const whatsAppOptOutSchema = z
    .object({
        language: z.enum(locales),
        person: z.object({ name: z.string() }),
        receiveWhatsApp: z.boolean(),
        optedOut: z.boolean(),
        /** A Guardian's link: it stops only the Guardian's copies of the minor's messages, in one Church */
        guardian: z.boolean(),
    })
    .meta({ id: "WhatsAppOptOut" });

export type WhatsAppOptOut = z.infer<typeof whatsAppOptOutSchema>;
