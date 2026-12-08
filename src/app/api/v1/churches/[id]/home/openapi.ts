import { z } from "zod";
import { churchHomeSchema, homeChurchParams } from "@/features/home/schemas";
import { ErrorResponseSchema, authenticated, registry } from "@/lib/openapi";

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/home",
    tags: ["Home"],
    summary: "Get the unified Church Home",
    description:
        "Returns the caller's authorised sections of the Church Home (`personal`, `nextService`, `churchAttention`, `ministryAttention`). `personal` is populated iff the caller holds an active Link in an active Church (and `null` for read-only Instance administrators or deactivated Churches), containing own Consent prompt (session-only; `null` for API keys), received Pending Swaps/Handovers (capped at 50, ordered by soonest affected Service with incoming Conflicts), upcoming published Assignments (capped at 20 with server-computed `urgencyBadge`; paginate further via `GET /api/v1/churches/{id}/schedules/my-assignments`), and sent Pending Swaps/Handovers (capped at 50). Performs zero database writes on deactivated Churches and never calls `openChurch`.",
    security: authenticated,
    request: { params: homeChurchParams },
    responses: {
        200: json("Unified Church Home", churchHomeSchema),
        400: error("Invalid Church id"),
        401: error("Missing or invalid credentials"),
        403: error("Missing permission or API key scope"),
        404: error("CHURCH_NOT_FOUND: no such Church, or none the caller can see"),
        429: error("Rate limit exceeded"),
    },
});
