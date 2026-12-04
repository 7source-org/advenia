import type { InvitationState, Person } from "@/features/persons/schemas";

/** The tabs of the Person dialog (`?tab=`); a tab the viewer may not see is absent. */
export const PERSON_TABS = ["data", "ministries", "unavailability", "privacy", "access"] as const;

export type PersonTab = (typeof PERSON_TABS)[number];

/** The People text of each Invitation state: its badge, and its name on the Access tab. */
export const INVITATION_TEXT = {
    pending: { badge: "badgeInvitationPending", state: "invitationPending" },
    expired: { badge: "badgeInvitationExpired", state: "invitationExpired" },
    declined: { badge: "badgeInvitationDeclined", state: "invitationDeclined" },
} as const satisfies Record<InvitationState, { badge: string; state: string }>;

/** A Person's Invitation as client components receive it (dates as ISO strings). */
export type InvitationView = Omit<NonNullable<Person["invitation"]>, "sentAt" | "expiresAt"> & { sentAt: string; expiresAt: string };

/** A Person as client components receive it (dates as ISO strings). */
export type ConsentView = Omit<NonNullable<Person["consent"]>, "sentAt" | "expiresAt" | "date"> & {
    sentAt: string | null;
    expiresAt: string | null;
    date?: string | null;
};

export type PersonView = Omit<Person, "createdAt" | "updatedAt" | "invitation" | "consent" | "removalDate"> & {
    removalDate?: string | null;
    createdAt: string;
    updatedAt: string;
    invitation?: InvitationView | null;
    consent?: ConsentView;
};

const toConsentView = ({ date, ...consent }: NonNullable<Person["consent"]>): ConsentView => ({
    ...consent,
    sentAt: consent.sentAt?.toISOString() ?? null,
    expiresAt: consent.expiresAt?.toISOString() ?? null,
    ...(date !== undefined && { date: date?.toISOString() ?? null }),
});

export const toPersonView = ({ invitation, consent, removalDate, ...person }: Person): PersonView => ({
    ...person,
    ...(removalDate !== undefined && { removalDate: removalDate?.toISOString() ?? null }),
    ...(consent && { consent: toConsentView(consent) }),
    // Omitted, as in the contract, for a reader who may not read it
    ...(invitation !== undefined && {
        invitation: invitation && {
            ...invitation,
            sentAt: invitation.sentAt.toISOString(),
            expiresAt: invitation.expiresAt.toISOString(),
        },
    }),
    createdAt: person.createdAt.toISOString(),
    updatedAt: person.updatedAt.toISOString(),
});

/** The People URL with these query parameters changed (null removes one), the rest kept. */
export function peopleHref(path: string, current: URLSearchParams, changes: Record<string, string | null>): string {
    const params = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path;
}
