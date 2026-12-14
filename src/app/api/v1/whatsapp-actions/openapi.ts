import { z } from "zod";
import { whatsAppActionSchema } from "@/features/notifications/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const json = (description: string, schema: z.ZodType) => ({ description, content: { "application/json": { schema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/whatsapp-actions/{token}",
    tags: ["Notifications"],
    summary: "Read what a WhatsApp template button opens",
    description:
        "Public, the token is the suffix of a Meta template button (`<origin>/whatsapp-action/{token}`) and is the proof; never an API key. Changes nothing. `details`: the Notification's Assignments as it stated them, its Ministry notes, and each Assignment's Response link token to read and answer it through `/api/v1/response-links/{token}` under the current rules; also the recipient's WhatsApp opt-out token, and in `welcomeSubject` the subject of the Welcome phrase to show with it (null: none). `consent`: the Consent request token for `/api/v1/consent/{token}`. `church`: the signed-in person's own Church page. 404 once the recipient was removed or the Notification expired.",
    security: [],
    request: { params: z.object({ token: z.string() }) },
    responses: {
        200: json("What the button opens", whatsAppActionSchema),
        401: json("Invalid API key", ErrorResponseSchema),
        403: json("SESSION_REQUIRED: an API key never opens someone's link", ErrorResponseSchema),
        404: json("WHATSAPP_ACTION_NOT_FOUND: unknown, altered or erased link", ErrorResponseSchema),
        429: json("Rate limit exceeded", ErrorResponseSchema),
    },
});
