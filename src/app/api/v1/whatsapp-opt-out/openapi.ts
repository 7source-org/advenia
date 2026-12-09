import { z } from "zod";
import { whatsAppOptOutSchema } from "@/features/whatsapp/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const params = z.object({ token: z.string() });
const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });
const responses = {
    200: json("The Person and current WhatsApp preference", whatsAppOptOutSchema),
    401: json("Invalid API key", ErrorResponseSchema),
    403: json("API key callers are forbidden", ErrorResponseSchema),
    404: json("Invalid link or the Person was removed", ErrorResponseSchema),
    429: json("Rate limit exceeded", ErrorResponseSchema),
};

registry.registerPath({
    method: "get",
    path: "/api/v1/whatsapp-opt-out/{token}",
    tags: ["Notifications"],
    summary: "Read what a WhatsApp opt-out link applies to",
    description: "The token is the proof. Opening the link changes nothing and requires no Login.",
    security: [],
    request: { params },
    responses,
});

registry.registerPath({
    method: "post",
    path: "/api/v1/whatsapp-opt-out/{token}/confirm",
    tags: ["Notifications"],
    summary: "Turn off WhatsApp for the Person authorized by the token",
    description: "Explicitly opts out across the Instance. Repeating the request leaves the preference off.",
    security: [],
    request: { params },
    responses,
});
