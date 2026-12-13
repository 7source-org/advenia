import { type ChurchRole, can } from "@/lib/auth/permissions";

/**
 * Whether the reader may open the Unified Schedule of a Service within their reach: with nothing published at it, only
 * those who may print, as its plan is not anyone else's to see. The schedules service enforces it; a page asks it
 * before linking there.
 */
export const opensUnifiedSchedule = (context: { churchRoles: readonly ChurchRole[] }, hasPublished: boolean) =>
    hasPublished || can(context, "church:print-schedules");
