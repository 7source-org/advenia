"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type ListPersonsQuery,
    type PersonStandingInput,
    type RegisterPersonInput,
    type SendInvitationInput,
    type UpdatePersonInput,
    listPersonsQuery,
    registerPersonSchema,
    sendInvitationSchema,
    updatePersonSchema,
} from "@/features/persons/schemas";
import { cancelInvitation, getMyPerson, registerPerson, sendInvitation, updatePerson } from "@/features/persons/service";
import { sendUnsentInvitations } from "@/features/persons/unsent-invitations";
import { type RemovePersonInput, recordWhatsAppAuthorizationSchema, removePersonSchema } from "@/features/privacy/schemas";
import {
    copyConsentLink,
    exportPersonData,
    getPersonWhatsAppAuthorization,
    recordWhatsAppAuthorization,
    removePerson,
    requestConsent,
} from "@/features/privacy/service";
import { type UnavailabilityFormOutput, createUnavailabilitySchema, updateUnavailabilitySchema } from "@/features/unavailability/schemas";
import { createChurchUnavailability, deleteChurchUnavailability, updateChurchUnavailability } from "@/features/unavailability/service";
import { runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { requireActor } from "@/lib/auth";
import { readPeoplePage } from "./people-page";

/** The People list searched by name: the text comes in the body, so it is in no address, history or proxy log. */
export async function searchPeopleAction(churchId: string, query: ListPersonsQuery) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        return readPeoplePage(context, listPersonsQuery.parse(query));
    });
}

/** Registers a Person; a refusal keeps its code and details (`EMAIL_TAKEN`, `POSSIBLE_DUPLICATE`) for the form. */
export async function registerPersonAction(churchId: string, input: RegisterPersonInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const person = await registerPerson(context, registerPersonSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/people`);
        return { id: person.id, name: person.name };
    });
}

/**
 * Edits a Person. `version` = the Person's `updatedAt` when the dialog opened: fails with STALE_RESOURCE if someone
 * changed the Person or its Link since; other refusals keep their code and details for the form.
 */
export async function updatePersonAction(churchId: string, personId: string, input: UpdatePersonInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const schema = updatePersonSchema(await getTranslations("Validation"));
        const person = await updatePerson(context, personId, schema.parse(input), new Date(version));
        revalidatePath(`/${context.church.slug}/people`);
        return { id: person.id, name: person.name };
    });
}

/**
 * Deactivates or reactivates a Person, or gives or removes the Church administrator role (`version` as for an edit).
 * Roles change what the Church's pages show (the banner, the menu, the actions): the whole Church is revalidated.
 */
export async function setPersonStandingAction(churchId: string, personId: string, input: PersonStandingInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const { active, churchAdministrator } = updatePersonSchema(await getTranslations("Validation")).parse(input);
        const person = await updatePerson(context, personId, { active, churchAdministrator }, new Date(version));
        revalidatePath(`/${context.church.slug}`, "layout");
        return { id: person.id, name: person.name };
    });
}

/** The read-only banner's "name myself administrator": the Instance administrator takes the role on their own Person. */
export async function nameMyselfAdministratorAction(churchId: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const context = await resolveChurchContext(actor, { id: churchId });
        const { personId } = await getMyPerson(actor);
        await updatePerson(context, personId, { churchAdministrator: true });
        revalidatePath(`/${context.church.slug}`, "layout");
    });
}

/** Invites everyone who had a login before the Church was imported and wasn't invited yet. */
export async function sendUnsentInvitationsAction(churchId: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const queued = await sendUnsentInvitations(context);
        revalidatePath(`/${context.church.slug}/people`);
        return queued;
    });
}

/** Invites a Person to a login, or invites them again (a new link, the old one dead). */
export async function sendInvitationAction(churchId: string, personId: string, input: SendInvitationInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await sendInvitation(context, personId, sendInvitationSchema.parse(input));
        revalidatePath(`/${context.church.slug}/people`);
    });
}

/** Cancels a Person's Invitation: the link they received stops working. */
export async function cancelInvitationAction(churchId: string, personId: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await cancelInvitation(context, personId);
        revalidatePath(`/${context.church.slug}/people`);
    });
}

/**
 * Removes a Person's data from the Church for good, confirmed by their name typed. Roles and Ministries change with
 * it: the whole Church is revalidated.
 */
export async function removePersonAction(churchId: string, personId: string, input: RemovePersonInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await removePerson(context, personId, removePersonSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}`, "layout");
    });
}

export async function requestConsentAction(churchId: string, personId: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await requestConsent(context, personId);
        revalidatePath(`/${context.church.slug}/people`);
    });
}

export async function copyConsentLinkAction(churchId: string, personId: string) {
    return runAction(
        async () => {
            const context = await resolveChurchContext(await requireActor(), { id: churchId });
            const result = await copyConsentLink(context, personId);
            revalidatePath(`/${context.church.slug}/people`);
            return result;
        },
        { rateLimit: false },
    );
}

export async function readPersonWhatsAppAuthorizationAction(churchId: string, personId: string) {
    return runAction(
        async () => getPersonWhatsAppAuthorization(await resolveChurchContext(await requireActor(), { id: churchId }), personId),
        { rateLimit: false },
    );
}

/** Records a WhatsApp authorization the Church obtained outside Advenia (Require consent off). */
export async function recordWhatsAppAuthorizationAction(churchId: string, personId: string, input: unknown) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        return recordWhatsAppAuthorization(
            context,
            personId,
            recordWhatsAppAuthorizationSchema(await getTranslations("Validation")).parse(input),
        );
    });
}

/** Both download formats use the same service budget and audit entry. */
export async function exportPersonAction(churchId: string, personId: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        return { json: JSON.stringify(await exportPersonData(context, personId)) };
    });
}

/** Records an Unavailability for the Person that holds only in this Church; nothing is declined and nobody is told. */
export async function createChurchUnavailabilityAction(churchId: string, personId: string, input: UnavailabilityFormOutput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await createChurchUnavailability(context, personId, createUnavailabilitySchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/people`);
    });
}

/** Replaces every field of one the Church recorded; `version` is its `updatedAt` (ISO). */
export async function updateChurchUnavailabilityAction(
    churchId: string,
    personId: string,
    id: string,
    input: UnavailabilityFormOutput,
    version: string,
) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const changes = updateUnavailabilitySchema(await getTranslations("Validation")).parse(input);
        await updateChurchUnavailability(context, personId, id, changes, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/people`);
    });
}

export async function deleteChurchUnavailabilityAction(churchId: string, personId: string, id: string, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await deleteChurchUnavailability(context, personId, id, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/people`);
    });
}
