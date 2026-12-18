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

/** The answer to an accepted send: Meta's message id (wamid). */
export const metaSentSchema = z.object({ messages: z.array(z.object({ id: z.string().min(1).max(200) })).min(1) });
/** An error answer; only its code is read. */
export const metaErrorSchema = z.object({ error: z.object({ code: z.number().int() }) });

export type MetaRemoteTemplate = z.infer<typeof remoteTemplate>;

const templateRef = {
    message_template_id: metaId,
    message_template_name: z.string().max(512),
    message_template_language: z.string().max(20),
};

/** One status of a message this Instance sent; anything but its correlation and outcome is dropped. */
const messageStatus = z.object({
    id: z.string().min(1).max(200),
    status: z.string().max(40),
    timestamp: z
        .union([
            z
                .string()
                .regex(/^\d{1,12}$/)
                .transform(Number),
            z.number().int().nonnegative(),
        ])
        .optional(),
    biz_opaque_callback_data: z.string().max(512).optional(),
});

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

const messagesChange = z.object({
    field: z.literal("messages"),
    value: z.object({
        metadata: z.object({ phone_number_id: metaId }),
        messages: z.array(z.unknown()).max(1000).optional(),
        statuses: z.array(z.unknown()).max(1000).optional(),
    }),
});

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

/** The statuses of messages sent from each sender number in an authenticated delivery; malformed ones are dropped. */
export function metaMessageStatuses(changes: unknown[]) {
    return changes.flatMap((value) => {
        const result = messagesChange.safeParse(value);
        if (!result.success) return [];
        const phoneNumberId = result.data.value.metadata.phone_number_id;
        return (result.data.value.statuses ?? []).flatMap((status) => {
            const parsed = messageStatus.safeParse(status);
            return parsed.success ? [{ phoneNumberId, ...parsed.data }] : [];
        });
    });
}

export type MetaMessageStatus = ReturnType<typeof metaMessageStatuses>[number];
export type MetaWebhook = z.infer<typeof metaWebhookSchema>;
export type MetaTemplateChange = ReturnType<typeof metaTemplateChanges>[number];

const inbound = z.object({
    id: z.string().min(1).max(200),
    from: z.string().regex(/^\d{7,15}$/),
    timestamp: z.coerce.number().int().positive(),
    type: z.enum(["text", "audio"]),
    text: z.object({ body: z.string() }).optional(),
    /** The message this one replies to (quotes), when it does */
    context: z.object({ id: z.string().min(1).max(200) }).optional(),
    audio: z
        .object({
            id: metaId,
            seconds: z.number().nonnegative().optional(),
            duration: z.number().nonnegative().optional(),
            file_size: z.number().nonnegative().optional(),
        })
        .optional(),
});
export function metaInbound(changes: unknown[], phoneNumberId: string) {
    return changes.flatMap((value) => {
        const parsed = messagesChange.safeParse(value).data?.value;
        if (parsed?.metadata.phone_number_id !== phoneNumberId) return [];
        return (parsed.messages ?? []).flatMap((entry) => {
            const message = inbound.safeParse(entry).data;
            return message ? [message] : [];
        });
    });
}
export const mediaMetadata = z.object({ url: z.url(), file_size: z.number().int().positive(), duration: z.number().positive().optional() });
