// Constants the browser takes without the schemas, and so without Zod; `schemas.ts` re-exports them.

export const PERSON_NAME_MAX_LENGTH = 100;

/**
 * The filter chips of the People list (`?filter=`): who is active (default), active Guests, active people with an
 * Invitation to a login (in any state), active people who neither serve in nor lead any Ministry, who is inactive.
 */
export const PERSON_FILTERS = [
    "active",
    "guests",
    "invitation",
    "no-ministry",
    "inactive",
    "consent-pending",
    "removal-scheduled",
] as const;

export type PersonFilter = (typeof PERSON_FILTERS)[number];
