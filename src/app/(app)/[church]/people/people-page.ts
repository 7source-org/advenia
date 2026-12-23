import type { ChurchContext } from "@/features/churches/service";
import type { ListPersonsQuery, Person } from "@/features/persons/schemas";
import { countPersons, listPersons } from "@/features/persons/service";
import { formatPhone } from "@/lib/phone";
import type { PeoplePage, PersonRow } from "./person-view";

/** Names every field it sends: spreading the Person would carry private notes, Guardians and birth dates along. */
const toPersonRow = (person: Person, country: string): PersonRow => ({
    id: person.id,
    name: person.name,
    photo: person.photo,
    churchOffice: person.churchOffice,
    contact: person.phone ? formatPhone(person.phone, country) : (person.email ?? null),
    ministries: person.ministries.map(({ id, name, color, leader }) => ({ id, name, color, leader })),
    active: person.active,
    guest: person.guest,
    minor: person.minor,
    hasLogin: person.hasLogin,
    churchAdministrator: person.churchAdministrator,
    removalDate: person.removalDate?.toISOString(),
    unavailabilityCount: person.unavailabilityCount,
    consent: person.consent && { state: person.consent.state },
    invitation: person.invitation && {
        state: person.invitation.state,
        sentAt: person.invitation.sentAt?.toISOString() ?? null,
    },
});

/** One page of the People list and its filters' counts, for the page and for the search's Server Action alike. */
export async function readPeoplePage(context: ChurchContext, query: ListPersonsQuery): Promise<PeoplePage> {
    const [persons, counts] = await Promise.all([
        listPersons(context, query),
        countPersons(context, { search: query.search, ministryId: query.ministryId }),
    ]);
    return { rows: persons.data.map((person) => toPersonRow(person, context.church.country)), pagination: persons.pagination, counts };
}
