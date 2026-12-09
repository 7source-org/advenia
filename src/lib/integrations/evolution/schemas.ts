import { z } from "zod";

export const connectionStateSchema = z.object({
    instance: z.object({
        instanceName: z.string(),
        state: z.enum(["open", "connecting", "close", "refused"]),
    }),
});

export const pairingQrSchema = z
    .string()
    .max(100_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/);

const qrResponseSchema = z.object({ base64: pairingQrSchema });
export const createResponseSchema = z.object({
    instance: z.object({ instanceName: z.string() }),
    qrcode: qrResponseSchema.optional(),
});
export const connectResponseSchema = z.union([qrResponseSchema, connectionStateSchema, z.object({ count: z.literal(0) })]);
