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
    }),
);

const externalId = z.string().min(1).max(200);
const outboundKey = z.object({ id: externalId, fromMe: z.literal(true) });

export const evolutionSendResponseSchema = z.object({ key: outboundKey, instanceId: externalId });

const webhookInstance = z.string().regex(/^advenia-[0-9a-f-]{36}$/);
export const evolutionDeliveryWebhookSchema = z.discriminatedUnion("event", [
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
