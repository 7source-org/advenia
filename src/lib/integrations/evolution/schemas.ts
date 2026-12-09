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
