import type { MinistryColor } from "@/features/ministries/schemas";
import type { InvitationState, Person, PersonCounts, PersonMinistry } from "@/features/persons/schemas";
import type { PersonWhatsAppAuthorization } from "@/features/privacy/schemas";
import type { Unavailability } from "@/features/unavailability/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { hrefWith } from "@/lib/href";

/** The tabs of the Person dialog (`?tab=`); a tab the viewer may not see is absent. */
export const PERSON_TABS = ["data", "ministries", "unavailability", "privacy", "access"] as const;

export type PersonTab = (typeof PERSON_TABS)[number];

/** The People text of each Invitation state: its badge, and its name on the Access tab. */
const INVITATION_TEXT = {
    pending: { badge: "badgeInvitationPending", state: "invitationPending" },
    expired: { badge: "badgeInvitationExpired", state: "invitationExpired" },
    declined: { badge: "badgeInvitationDeclined", state: "invitationDeclined" },
} as const satisfies Record<InvitationState, { badge: string; state: string }>;

/** The text of an Invitation, one brought by a Church import and not sent yet told apart. */
export const invitationText = ({ state, sentAt }: Pick<InvitationView, "state" | "sentAt">) =>
    sentAt === null ? ({ badge: "badgeInvitationUnsent", state: "invitationUnsent" } as const) : INVITATION_TEXT[state];

/** A Person's Invitation as client components receive it (dates as ISO strings). */
export type InvitationView = Omit<NonNullable<Person["invitation"]>, "sentAt" | "expiresAt"> & {
    /** Both null: not sent yet */
    sentAt: string | null;
    expiresAt: string | null;
};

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

/** What the badges of a Person read, in the list and in the open Person. */
export type PersonStatus = Pick<
    PersonView,
    "active" | "guest" | "minor" | "hasLogin" | "churchAdministrator" | "removalDate" | "unavailabilityCount"
> & {
    consent?: Pick<ConsentView, "state">;
    invitation?: Pick<InvitationView, "state" | "sentAt"> | null;
};

/** A Ministry a Person may be put in, or the list narrowed to. */
export type MinistryOption = { id: string; name: string; color: MinistryColor };

/** A row of the People list: only what its table shows. The full record goes to the browser for the open Person alone. */
export type PersonRow = Pick<PersonView, "id" | "name" | "photo" | "churchOffice"> &
    PersonStatus & {
        /** The phone as the Church reads it, else the e-mail; null = none, or not for this reader */
        contact: string | null;
        ministries: Pick<PersonMinistry, "id" | "name" | "color" | "leader">[];
    };

/** One page of the People list, with how many people each filter shows. */
export type PeoplePage = { rows: PersonRow[]; pagination: Paginated<PersonRow>["pagination"]; counts: PersonCounts };

/** What the open Person's Unavailability tab shows. */
export type PersonUnavailabilities = {
    /** Every one the viewer may see that holds for the Person here: the Church's, and the person's own read-only */
    items: Unavailability[];
    /** Whether the viewer records the Church's for this Person now (an active Link) */
    canRecord: boolean;
};

/**
 * The tabs of the open Person besides Data, each with what it shows. The page composes them (`composePersonTabs`): one the
 * viewer may not see is absent.
 */
export type PersonTabContents = {
    ministries: {
        /** The Ministries the viewer adds people to and removes them from */
        manageable: MinistryOption[];
    };
    unavailability?: PersonUnavailabilities & { churchName: string };
    /** `manage`: the Church's administrators; `consent`: who reads where it stands, and may ask for it */
    privacy?: { view: "manage"; authorization: PersonWhatsAppAuthorization } | { view: "consent"; canRequest: boolean };
    access?:
        | {
              view: "login";
              /** The Person is the viewer: taking the role is giving it up */
              self: boolean;
              canNameAdministrators: boolean;
          }
        | { view: "invitation"; canInvite: boolean };
};

/** The Person the address names (`?person=`), as the page read them. */
export type OpenPerson = {
    /** The id in the address */
    id: string;
    /** null: no such Person in this Church, or not for this viewer, and never which */
    record: {
        person: PersonView;
        tabs: PersonTabContents;
        /** null: the viewer does not edit the Person */
        edit: { canWriteNotes: boolean } | null;
    } | null;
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
            sentAt: invitation.sentAt?.toISOString() ?? null,
            expiresAt: invitation.expiresAt?.toISOString() ?? null,
        },
    }),
    createdAt: person.createdAt.toISOString(),
    updatedAt: person.updatedAt.toISOString(),
});

/** The People URL with these query parameters changed (null removes one), the rest kept. */
export const peopleHref = hrefWith;
