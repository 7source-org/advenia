import { z } from "zod";

export const connectionStateSchema = z.object({
    instance: z.object({
        instanceName: z.string(),
        state: z.enum(["open", "connecting", "close", "refused"]).optional(),
    }),
});

export const pairingQrSchema = z
    .string()
    .max(100_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/);

const qrResponseSchema = z
    .object({
        base64: pairingQrSchema.nullable().optional(),
        count: z.number().int().nonnegative().optional(),
    })
    .refine(({ base64, count }) => !!base64 || count !== undefined);
export const createResponseSchema = z.object({
    instance: z.object({ instanceName: z.string() }),
    qrcode: qrResponseSchema.nullish(),
});
export const connectResponseSchema = z.union([
    qrResponseSchema,
    connectionStateSchema,
    z.object({ instance: z.object({ instanceName: z.string(), status: z.literal("refused") }), qrcode: qrResponseSchema.nullish() }),
]);

export const evolutionInstanceListSchema = z.array(
    z.object({
        name: z.string(),
        connectionStatus: z.string(),
        /** The connected number's own JID (`<digits>@s.whatsapp.net`), once paired */
        ownerJid: z.string().max(200).nullish(),
    }),
);

/** A WhatsApp group JID, as EvolutionAPI names a group */
export const evolutionGroupJid = z.string().regex(/^[\d-]{5,60}@g\.us$/);
/** The groups the connected number takes part in (`group/fetchAllGroups`, without participants) */
export const evolutionGroupListSchema = z
    .array(z.object({ id: z.string(), subject: z.string().max(500).nullish(), size: z.number().int().nonnegative().nullish() }))
    .max(5000)
    .transform((groups) => groups.filter((group) => evolutionGroupJid.safeParse(group.id).success));
/** A group's current participants (`group/participants`): a LID-addressed one may carry its phone number apart */
export const evolutionParticipantsSchema = z.object({
    participants: z.array(z.object({ id: z.string().max(200), phoneNumber: z.string().max(200).nullish() })).max(5000),
});

const externalId = z.string().min(1).max(200);
const outboundKey = z.object({ id: externalId, fromMe: z.literal(true) });

export const evolutionSendResponseSchema = z.object({ key: outboundKey, instanceId: externalId });

const quoted = z.object({
    stanzaId: externalId.nullish(),
    /** In a group: who wrote the quoted message */
    participant: externalId.nullish(),
    /** In a group: whom the message mentions */
    mentionedJid: z.array(externalId).max(1024).nullish(),
});

const webhookInstance = z.string().regex(/^advenia-[0-9a-f-]{36}$/);
export const evolutionDeliveryWebhookSchema = z.discriminatedUnion("event", [
    z.object({
        event: z.literal("messages.upsert"),
        instance: webhookInstance,
        data: z.object({
            key: z.object({
                id: externalId,
                fromMe: z.boolean(),
                remoteJid: externalId,
                remoteJidAlt: externalId.nullish(),
                senderPn: externalId.nullish(),
                /** In a group (`remoteJid` ends in `@g.us`): who sent it, by phone JID or by LID */
                participant: externalId.nullish(),
                /** In a group addressed by LID: the sender's phone JID, when WhatsApp gave it */
                participantAlt: externalId.nullish(),
            }),
            /** The connected instance that received it: with the quoted id, what a quote correlates to */
            instanceId: externalId.optional(),
            /** The message this one replies to (quotes): EvolutionAPI v2 repeats here what the text message carries */
            contextInfo: quoted.nullish(),
            messageTimestamp: z.coerce.number().int().positive().optional(),
            message: z
                .object({
                    conversation: z.string().optional(),
                    extendedTextMessage: z.object({ text: z.string(), contextInfo: quoted.nullish() }).optional(),
                    audioMessage: z
                        .object({
                            seconds: z.number().nonnegative().optional(),
                            fileLength: z
                                .union([
                                    z.coerce.number().nonnegative(),
                                    z.object({ low: z.number().nonnegative(), high: z.literal(0) }).transform((v) => v.low),
                                ])
                                .optional(),
                        })
                        .optional(),
                })
                .nullish(),
        }),
    }),
    z.object({
        event: z.literal("send.message"),
        instance: webhookInstance,
        data: evolutionSendResponseSchema.extend({
            message: z.object({
                conversation: z.string().max(100_000).optional(),
                extendedTextMessage: z.object({ text: z.string().max(100_000) }).optional(),
            }),
        }),
    }),
    z.object({
        event: z.literal("connection.update"),
        instance: webhookInstance,
        data: z.object({ state: z.string().max(40) }),
    }),
    z.object({
        event: z.literal("messages.update"),
        instance: webhookInstance,
        data: z.object({ keyId: externalId, instanceId: externalId, fromMe: z.boolean(), status: z.string().max(40) }),
    }),
]);

export type EvolutionDeliveryWebhook = z.infer<typeof evolutionDeliveryWebhookSchema>;

export const evolutionAudioSchema = z.object({ base64: z.base64().min(4) });
