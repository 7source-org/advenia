import { z } from "zod";

const metaId = z.union([z.string().regex(/^\d{1,40}$/), z.number().int().nonnegative().transform(String)]);
export const metaTemplateStatusSchema = z.string().max(40);
export const metaTemplateCategorySchema = z.string().max(40);

export const metaPhoneNumberSchema = z.object({ id: metaId, display_phone_number: z.string().max(40).optional() });

const remoteTemplate = z.object({
    id: metaId,
    name: z.string().max(512),
    language: z.string().max(20),
    status: metaTemplateStatusSchema,
    category: metaTemplateCategorySchema,
});
export const metaTemplateListSchema = z.object({ data: z.array(remoteTemplate).max(1000) });
export const metaTemplateCreatedSchema = z.object({
    id: metaId,
    status: metaTemplateStatusSchema,
    category: metaTemplateCategorySchema,
});
export const metaTemplateEditedSchema = z.object({ success: z.literal(true) });

export type MetaRemoteTemplate = z.infer<typeof remoteTemplate>;

const templateRef = {
    message_template_id: metaId,
    message_template_name: z.string().max(512),
    message_template_language: z.string().max(20),
};

/** The template lifecycle fields this Instance reads; any other field of the same delivery is ignored here. */
const change = z.discriminatedUnion("field", [
    z.object({
        field: z.literal("message_template_status_update"),
        value: z.object({
            ...templateRef,
            event: metaTemplateStatusSchema,
            reason: z.string().max(1000).nullish(),
        }),
    }),
    z.object({
        field: z.literal("template_category_update"),
        value: z.object({
            ...templateRef,
            previous_category: metaTemplateCategorySchema.optional(),
            new_category: metaTemplateCategorySchema.optional(),
        }),
    }),
]);

export const metaWebhookSchema = z.object({
    object: z.literal("whatsapp_business_account"),
    entry: z
        .array(
            z.object({
                id: metaId,
                /** Seconds since the epoch, when Meta sent the change */
                time: z.number().int().nonnegative().optional(),
                changes: z.array(z.unknown()).max(100),
            }),
        )
        .max(100),
});

/** Template changes of an authenticated delivery; unrelated fields are dropped rather than rejected. */
export function metaTemplateChanges(changes: unknown[]) {
    return changes.flatMap((value) => {
        const result = change.safeParse(value);
        return result.success ? [result.data] : [];
    });
}

export type MetaWebhook = z.infer<typeof metaWebhookSchema>;
export type MetaTemplateChange = ReturnType<typeof metaTemplateChanges>[number];
