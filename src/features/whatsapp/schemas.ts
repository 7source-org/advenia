import { z } from "zod";
import { locales } from "@/i18n/config";

export const whatsAppProviderSchema = z.enum(["off", "evolution"]);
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
