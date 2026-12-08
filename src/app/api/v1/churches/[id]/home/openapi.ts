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
        "Returns the caller's authorised sections of the Church Home (`personal`, `nextService`, `churchAttention`, `ministryAttention`). On active Churches, materializes weekly Service series occurrences across the fixed 28-day local window `[today, today + 27 days]` (with system-generated `service.generate` audit entries) and reconciles outdated Service hours before evaluating sections. `personal` is populated iff the caller holds an active Link in an active Church (and `null` for read-only Instance administrators or deactivated Churches), containing own Consent prompt (session-only; `null` for API keys), received Pending Swaps/Handovers (capped at 50, ordered by soonest affected Service with incoming Conflicts), upcoming published Assignments (capped at 20 with server-computed `urgencyBadge`; paginate further via `GET /api/v1/churches/{id}/schedules/my-assignments`), and sent Pending Swaps/Handovers (capped at 50). `nextService` is evaluated for every caller with `church:view` (including read-only Instance administrators and deactivated Churches) and returns the next upcoming or in-progress non-cancelled Service (uncapped beyond 4 weeks, tie-broken by `(localDate, startTime, name, id)`) together with its Published Schedules grouped by Ministry (`nameKey ASC`), hiding Declined Assignments, omitting empty Ministries, and honouring contact-free `schedulePeople` Consent masking. `churchAttention` is populated iff the Church is active and the caller holds `church:administer` (otherwise `null`), surfacing Privacy notice setup (`privacySetupNeeded`), Services needing time zone review (`timePendingServices`, uncapped beyond 4 weeks, capped at 50), leaderless active Ministries (`leaderlessMinistries`, `nameKey ASC`, capped at 50), and the count of active Links awaiting Consent (`consentPendingCount`, `null` when `requireConsent` is off). `ministryAttention` is available on active Churches to Church administrators and Ministry leaders. It lists Schedule planning, vacancies and unreplaced declines before a Service starts, and pending follow-up, live Conflicts, failed notifications and awaiting Consent until it ends (including overnight Services). Managed Ministries are ordered own-led first, with no item cap through local day 27. Assignment identities are contact-free. An empty array means all caught up, and null means no access. Performs zero database writes on deactivated Churches and never calls `openChurch`.",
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
