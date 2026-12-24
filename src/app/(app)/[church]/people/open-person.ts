import type { ChurchContext } from "@/features/churches/service";
import type { Person } from "@/features/persons/schemas";
import { getPerson } from "@/features/persons/service";
import type { PersonWhatsAppAuthorization } from "@/features/privacy/schemas";
import { getPersonWhatsAppAuthorization } from "@/features/privacy/service";
import { listChurchUnavailabilities, mayRecordUnavailability } from "@/features/unavailability/service";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { type MinistryOption, type OpenPerson, type PersonTabContents, type PersonUnavailabilities, toPersonView } from "./person-view";

type PersonReads = {
    person: Person;
    /** null: the viewer may not see them */
    unavailabilities: PersonUnavailabilities | null;
    /** null: the viewer does not manage the Church's people */
    authorization: PersonWhatsAppAuthorization | null;
};

/** What `read` gives, or null when it is refused with one of these statuses. */
async function unlessRefused<T>(statuses: number[], read: Promise<T>): Promise<T | null> {
    try {
        return await read;
    } catch (error) {
        if (error instanceof ApiError && statuses.includes(error.status)) return null;
        throw error;
    }
}

async function readUnavailabilities(context: ChurchContext, personId: string): Promise<PersonUnavailabilities | null> {
    if (!can(context, "church:unavailability")) return null;
    const read = Promise.all([
        // Past ones are erased daily and a person has a handful: the first page is all of them
        listChurchUnavailabilities(context, personId, { page: 1, pageSize: MAX_PAGE_SIZE }),
        mayRecordUnavailability(context, personId),
    ]);
    // Refused to a Ministry leader outside the person's Ministries and Schedules
    const answer = await unlessRefused([403], read);
    return answer && { items: answer[0].data, canRecord: answer[1] };
}

/** Everything the open Person's tabs show, once the viewer is known to read them; null when they can't be read. */
export async function readPerson(context: ChurchContext, personId: string): Promise<PersonReads | null> {
    const person = await unlessRefused([403, 404], getPerson(context, personId));
    if (!person) return null;
    const [unavailabilities, authorization] = await Promise.all([
        readUnavailabilities(context, personId),
        can(context, "church:manage-people") ? getPersonWhatsAppAuthorization(context, personId) : null,
    ]);
    return { person, unavailabilities, authorization };
}

/** The tabs this viewer sees of the Person, besides Data. */
function composePersonTabs(
    context: ChurchContext,
    { person, unavailabilities, authorization }: PersonReads,
    manageable: MinistryOption[],
): PersonTabContents {
    const manages = can(context, "church:manage-people");
    const tabs: PersonTabContents = { ministries: { manageable } };
    if (unavailabilities) tabs.unavailability = { ...unavailabilities, churchName: context.church.name };
    // Left out of the Person for who may not read it
    if (person.consent) {
        tabs.privacy = authorization
            ? { view: "manage", authorization }
            : { view: "consent", canRequest: can(context, "church:register-people") };
    }
    if (person.hasLogin) {
        tabs.access = {
            view: "login",
            self: person.id === context.link?.personId,
            // The Instance administrator's view stays read-only: they act on a Church by naming themselves first
            canNameAdministrators: manages && can(context, "church:administrators"),
        };
    } else if (person.hasLogin === false) {
        tabs.access = { view: "invitation", canInvite: manages };
    }
    return tabs;
}

/** The Person of `?person=` for the dialog over the list: with the tabs this viewer sees, or known to be not available. */
export function toOpenPerson(context: ChurchContext, id: string, reads: PersonReads | null, manageable: MinistryOption[]): OpenPerson {
    if (!reads) return { id, record: null };
    return {
        id,
        record: {
            person: toPersonView(reads.person),
            tabs: composePersonTabs(context, reads, manageable),
            edit: can(context, "church:manage-people") ? { canWriteNotes: can(context, "church:people-notes") } : null,
        },
    };
}
