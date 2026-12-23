import { z } from "zod";
import {
    listPersonsQuery,
    personCountsQuery,
    personCountsSchema,
    personInvitationSchema,
    personSchema,
    registerPersonSchema,
    sendInvitationSchema,
    unsentInvitationsSchema,
    updatePersonSchema,
} from "@/features/persons/schemas";
import { churchDataBlockSchema, removePersonSchema } from "@/features/privacy/schemas";
import { paginatedSchema } from "@/lib/api/pagination";
import { ErrorResponseSchema, authenticated, registerPeopleList, registry } from "@/lib/openapi";

export const Person = personSchema.meta({ id: "Person" });
const PersonCounts = personCountsSchema.meta({ id: "PersonCounts" });
// Documentation only: the English translator isn't needed to describe the shape
const noTranslation = ((key: string) => key) as never;
const RegisterPerson = registerPersonSchema(noTranslation).meta({ id: "RegisterPerson" });
const UpdatePerson = updatePersonSchema(noTranslation).meta({ id: "UpdatePerson" });
const SendInvitation = sendInvitationSchema.meta({ id: "SendInvitation" });
const RemovePerson = removePersonSchema(noTranslation).meta({ id: "RemovePerson" });

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const error = (description: string) => json(description, ErrorResponseSchema);
const withEtag = {
    ETag: {
        description: "Version of the Person and its Link in this Church — send it back in If-Match",
        schema: { type: "string" as const },
    },
};
const churchParam = z.object({ id: z.string().meta({ description: "The Church's id" }) });
const personParams = churchParam.extend({ personId: z.string().meta({ description: "The Person's id" }) });
const common = { 401: error("Missing or invalid credentials"), 429: error("Rate limit exceeded") };
const notFound = (what: string) =>
    error(`CHURCH_NOT_FOUND: the Church is out of the caller's reach (no active Link in it, unless an Instance administrator); ${what}`);
const readers =
    "Not one of the Church's administrators, a leader of one of its Ministries nor an Instance administrator (`church:people`), or an API key without the read scope";

const DOCS = `A Person is someone the Church knows, with or without a login; their Link holds what the Church keeps about them
(church office, notes, the Guest mark, whether they are active). People are referred to by \`personId\` everywhere.

- The Church's administrators read every field; an Instance administrator every field but \`notes\`. A leader of one of
  its Ministries reads everyone's id, name, photo, church office, Guest mark and "where from", \`active\` and
  Ministries; \`phone\`, \`email\` and \`language\` only of the people serving in or leading the Ministries they lead,
  and their own; inactive people only from those Ministries; never \`birthDate\`, \`hasLogin\`,
  \`churchAdministrator\`, \`lastUsedAt\`, \`invitation\`, \`deactivatedAt\`, \`deactivationCause\` or \`notes\`. Fields a reader may not read are **omitted**,
  never sent as null. An API key sees exactly what its owner sees.
- \`minor\` is derived from the Guardian on this Church’s Link. \`guardian\` (name, E.164 phone, lowercased e-mail) is returned to administrators and webhooks, never Ministry leaders. Registration accepts a Guardian with a name and at least one contact (\`GUARDIAN_CONTACT_REQUIRED\`); a minor’s own contact is optional. Leaders may supply it only at registration. PATCH accepts \`guardian\` or null; clearing it requires the person’s own contact (\`CONTACT_REQUIRED\`).
- A login's Person shows the login's own name, e-mail, photo and language; phone and birth date are always the Person's.
- \`phone\` is E.164; \`language\` null means the Church's default language (and follows it).
- \`photo\` is the URL of \`GET /persons/{personId}/photo\` (the login's avatar or the Person's own photo), carrying a
  version that changes with the photo; for a login whose picture came from a social sign-in, that picture's own URL;
  null when there is none.
- \`invitation\` is the Person's Invitation to a login (\`PersonInvitation\`): \`pending\`, \`expired\` or \`declined\`,
  with when it was sent and when it expires; null when there is none (always, for a Person with a login). A pending one
  with both dates null was brought by a Church import and not sent yet: it has no link to accept.
- \`deactivatedAt\` and \`deactivationCause\` say when and why an inactive Person was deactivated in this Church:
  \`administrator\` (one of its administrators), \`consentRefused\` or \`consentRevoked\` (the person, or their Guardian,
  refused or revoked consent). Both null while active: reactivating clears them, and a later deactivation starts over.`;

const PHOTO = `**Photo**: upload the image first (\`POST /api/v1/uploads\`, crop it before: it is stored as sent) and send its id in
\`photoUploadId\`. PNG, JPEG or WebP up to 2 MB, judged by the content; the upload is used up.`;

const base = "/api/v1/churches/{id}/persons";

registerPeopleList(
    {
        method: "get",
        path: base,
        tags: ["People"],
        summary: "List the Church's people",
        description: `${DOCS}

\`filter\`: \`active\` (default), \`guests\` (active Guests), \`invitation\` (active people with an Invitation to a
login, in any state), \`no-ministry\` (active people who neither serve in nor lead a Ministry) or \`inactive\`.
\`ministryId\` narrows it to who serves in or leads that Ministry. A Ministry leader may not use \`invitation\` (403).`,
        security: authenticated,
        request: { params: churchParam, query: listPersonsQuery },
        responses: {
            200: json("A page of the Church's people", paginatedSchema(Person)),
            ...common,
            403: error(readers),
            404: notFound("no one is listed"),
        },
    },
    { summary: "Search the Church's people", schema: "SearchPersons", matches: "matches the name only, never the e-mail or the phone" },
);

registerPeopleList(
    {
        method: "get",
        path: `${base}/counts`,
        tags: ["People"],
        summary: "How many people each filter shows",
        description:
            "The count per `filter` of `GET /persons` for the same `ministryId`: the People screen's filter chips. Only the filters the caller may use: no `invitation` for a Ministry leader.",
        security: authenticated,
        request: { params: churchParam, query: personCountsQuery },
        responses: {
            200: json("Count per filter", PersonCounts),
            ...common,
            403: error(readers),
            404: notFound("nothing is counted"),
        },
    },
    {
        summary: "How many people each filter shows for a search",
        schema: "SearchPersonCounts",
        matches: "matches the name only, never the e-mail or the phone",
    },
);

registry.registerPath({
    method: "post",
    path: base,
    tags: ["People"],
    summary: "Register a Person in the Church",
    description: `Registers a Person without a login (the Church's administrators, and its Ministry leaders into at least one
of the Ministries they lead, without \`churchOffice\`, \`notes\` or \`invite\`): a \`name\` and at least a \`phone\` or an
\`email\`. The phone may be national (read as one of the Church's country) or international, and is stored in E.164; the
e-mail is lower-cased. \`guestFrom\` is kept only with \`guest\`. An e-mail with a login in another Church is registered
as any new e-mail: logins are joined only through an invitation. \`invite: true\` also sends the Person an Invitation to
a login (the Church's administrators; needs an \`email\`), \`inviteAsChurchAdministrator\` as on
\`POST /persons/{personId}/invitation\`. \`ministryIds\` puts them among who serves in those Ministries at once
(each one of the Church's, sent as \`ministry.person_added\`). Send an \`Idempotency-Key\` to retry safely.

${PHOTO}`,
    security: authenticated,
    request: { params: churchParam, body: { content: { "application/json": { schema: RegisterPerson } } } },
    responses: {
        201: { ...json("Person registered", Person), headers: withEtag },
        400: error(
            "Invalid data; CONTACT_REQUIRED: neither phone nor e-mail; MINISTRY_REQUIRED: a Ministry leader sent no `ministryIds`; PHONE_INVALID; BIRTH_DATE_INVALID: in the future or more than 120 years ago; UPLOAD_NOT_CLAIMABLE: `photoUploadId` is not an unused upload of the caller's; UNSUPPORTED_FILE_TYPE; FILE_TOO_LARGE",
        ),
        ...common,
        403: error(
            "Not one of the Church's administrators nor a Ministry leader (`church:register-people`); a leader sending a Ministry they don't lead (`ministry:manage-people`), `churchOffice` or `invite` (`church:manage-people`) or `notes` (`church:people-notes`); or an API key without the write scope",
        ),
        404: notFound("nothing was registered; MINISTRY_NOT_FOUND: one of `ministryIds` isn't a Ministry of the Church"),
        409: error(`EMAIL_REQUIRED: \`invite\` without an \`email\`. EMAIL_TAKEN: another Person of the Church (inactive ones included) has this e-mail; \`details\` gives their
\`name\`, whether they are \`inactive\` and, for an administrator, their \`personId\` to reactivate them instead.
POSSIBLE_DUPLICATE: other Persons of the Church have this phone; \`details.names\` lists them; send \`confirmDuplicate: true\` to register anyway.`),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{personId}`,
    tags: ["People"],
    summary: "Get a Person of the Church",
    description: DOCS,
    security: authenticated,
    request: { params: personParams },
    responses: {
        200: { ...json("Person", Person), headers: withEtag },
        ...common,
        403: error(readers),
        404: notFound("or PERSON_NOT_FOUND: the Person has no Link in this Church"),
    },
});

registry.registerPath({
    method: "patch",
    path: `${base}/{personId}`,
    tags: ["People"],
    summary: "Edit a Person of the Church",
    description: `The Church's administrators edit a Person: only the fields sent change, and \`null\` clears one. Send the
\`ETag\` of \`GET\` in \`If-Match\`: it is the version of the Person and its Link in this Church together.

- A Person **without a login** is entirely the Church's: every field, with the rules of registration (a phone or an
  e-mail always kept, the e-mail unique in the Church, a repeated phone only warns).
- A Person **with a login** keeps their own name, contacts, birth date, language and photo: only \`churchOffice\`,
  \`notes\`, \`guest\` and \`guestFrom\` may be sent.
- Changing or clearing the \`email\` of a Person without a login cancels their Invitation, as deactivating does.
- \`receiveReminders: false\` turns off the reminders of a Person without a login (as they asked), in every Church;
  essential Notifications still arrive. A login's reminders are their own preference.
- Turning \`guest\` off clears \`guestFrom\`. An edit that changes nothing changes no version and sends no event.
- \`active: false\` **deactivates** the Person in this Church (reversible), in one go: their Church administrator role
  and every Ministry leadership end (\`ministry.leader_removed\` for each); the Ministries they serve in and the rest
  are kept. A login loses access to this Church only. It records \`deactivatedAt\` and \`deactivationCause:
  administrator\`. \`active: true\` reactivates them with no role nor leadership, clearing both.
- \`churchAdministrator\` makes a Person with a login one of the Church's administrators, or removes the role (the
  Church administrators, and the Instance administrator). The Church always keeps an active administrator.
- **Naming oneself**: the Instance administrator sends \`{ "churchAdministrator": true }\` alone on their own Person
  (\`personId\` of \`GET /api/v1/me\`), even in a Church they aren't linked to: it ties them to it, reactivating a
  deactivated Link, and is recorded as \`church.administrator-self-name\`.

${PHOTO} \`photoUploadId: null\` clears the photo and deletes its file.`,
    security: authenticated,
    request: {
        params: personParams,
        headers: z.object({ "If-Match": z.string().optional().meta({ description: "The ETag of the Person read" }) }),
        body: { content: { "application/json": { schema: UpdatePerson } } },
    },
    responses: {
        200: { ...json("Person edited", Person), headers: withEtag },
        400: error(
            "Invalid data; CONTACT_REQUIRED: the edit leaves neither phone nor e-mail; PERSON_NAME_REQUIRED; PHONE_INVALID; BIRTH_DATE_INVALID; UPLOAD_NOT_CLAIMABLE; UNSUPPORTED_FILE_TYPE; FILE_TOO_LARGE",
        ),
        ...common,
        403: error(
            "Not one of the Church's administrators (`church:manage-people`; `church:administrators` for `churchAdministrator`), or an API key without the write scope",
        ),
        404: notFound("or PERSON_NOT_FOUND: the Person has no Link in this Church"),
        409: error(`PERSON_HAS_LOGIN: name, phone, e-mail, birth date, language, reminders or photo sent for a Person with a login, theirs to keep.
EMAIL_TAKEN: another Person of the Church has the e-mail (\`details\` as on registration). POSSIBLE_DUPLICATE: other
Persons of the Church have the new phone; send \`confirmDuplicate: true\` to save anyway. LAST_CHURCH_ADMINISTRATOR: the
Church's last active administrator can't be deactivated nor lose the role. PERSON_WITHOUT_LOGIN: only a Person with a
login can be a Church administrator. PERSON_INACTIVE: an inactive Person can't be one.`),
        412: error("STALE_RESOURCE: the Person or its Link in this Church changed since the ETag sent in If-Match"),
    },
});

registry.registerPath({
    method: "delete",
    path: `${base}/{personId}`,
    tags: ["People"],
    summary: "Remove a Person's data from the Church",
    description: `A Church administrator removes a Person from the Church for good, active or not (no need to deactivate first),
typing their name as \`confirmation\` (as the Church shows it). It can't be undone: to stop scheduling someone while
keeping their record, deactivate them instead (\`PATCH\` with \`active: false\`).

- Their Link goes with everything on it: the Ministries they serve in and lead, the Church administrator role, church
  office, notes, the Guest mark and their pending Invitation. A Person **without a login** goes too, with their photo.
  A Person **with a login** keeps their login and their other Churches.
- The Church's webhook deliveries naming the Person are deleted, and \`person.removed\` (\`{ personId, churchId }\`)
  tells its integrations to erase what they hold about them. The marks that fall send no events of their own.
- Their Notifications in the Church leave the app, their pending ones and Response links are erased, and an e-mail
  still waiting never goes out. The Delivery log keeps their entries as "Removed person", without the address, and
  leaders' decline Notifications that named them read "Removed person" (\`person: null\`).
- The audit history stays, without personal data: entries about the Person show "Removed person". The removal is
  recorded as \`link.remove\` with the reason \`administrator\`.
- The Person is not found in the Church from then on (404 everywhere).

Only from a signed-in session, never an API key: a leaked key must not erase people.`,
    security: authenticated,
    request: { params: personParams, body: { content: { "application/json": { schema: RemovePerson } } } },
    responses: {
        204: { description: "Person removed" },
        400: error("Invalid data; CONFIRMATION_MISMATCH: `confirmation` isn't the Person's name: nothing was removed"),
        ...common,
        403: error(
            "Not one of the Church's administrators (`church:manage-people`: Ministry leaders never remove, nor does the Instance administrator unless named one of the Church's administrators); SESSION_REQUIRED: called with an API key",
        ),
        404: notFound("or PERSON_NOT_FOUND: the Person has no Link in this Church"),
        409: error("LAST_CHURCH_ADMINISTRATOR: the Church's last active administrator can't be removed"),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{personId}/photo`,
    tags: ["People"],
    summary: "A Person's photo",
    description: `The login's avatar for a Person with a login, otherwise the Person's own photo. Readable by everyone with
an active Link in the Church and by an Instance administrator, inactive Persons included. Use the URL in the Person's
\`photo\` field: it carries a version, so the image may be cached.`,
    security: authenticated,
    request: { params: personParams },
    responses: {
        200: {
            description: "The image",
            content: Object.fromEntries(
                ["image/png", "image/jpeg", "image/webp"].map((type) => [type, { schema: { type: "string", format: "binary" } }]),
            ),
        },
        ...common,
        403: error("An API key without the read scope"),
        404: notFound("or PERSON_NOT_FOUND: the Person has no Link in this Church; PHOTO_NOT_FOUND: the Person has no photo"),
    },
});

const INVITATION = `An **Invitation** offers a Person without a login one: the person receives one neutral e-mail naming the
Church and the inviter (the same whether or not the address already has a login elsewhere) with a link valid 7 days.
Nothing is created or linked until they accept, and they may decline. Only the Church's administrators invite; each
inviter sends at most 30 an hour (UI and API alike).`;

registry.registerPath({
    method: "post",
    path: `${base}/{personId}/invitation`,
    tags: ["People"],
    summary: "Invite a Person to a login, or invite them again",
    description: `${INVITATION}

Sends the Person's Invitation or, when they have one in any state, sends it again: a new link and expiry, the old link
dead, no longer declined. Only a Person without a login, with an e-mail and an active Link. \`asChurchAdministrator\`
(default false) makes them one of the Church's administrators when they accept. The body may be empty.`,
    security: authenticated,
    request: { params: personParams, body: { content: { "application/json": { schema: SendInvitation } } } },
    responses: {
        201: json("Invitation sent", personInvitationSchema),
        400: error("Invalid data"),
        ...common,
        403: error("Not one of the Church's administrators (`church:manage-people`), or an API key without the write scope"),
        404: notFound("or PERSON_NOT_FOUND: the Person has no Link in this Church"),
        409: error(
            "PERSON_HAS_LOGIN: the Person already has a login; EMAIL_REQUIRED: the Person has no e-mail; PERSON_INACTIVE: their Link is inactive",
        ),
    },
});

const UNSENT = `An imported Church brings an Invitation, not sent yet, for everyone who had a login or a pending Invitation at
the source. Those of its Church administrators are sent when the Church is first activated.`;
const unsentResponses = {
    ...common,
    403: error("Not one of the Church's administrators (`church:manage-people`); SESSION_REQUIRED: an API key"),
    404: notFound("no Invitation is counted or sent"),
};

registry.registerPath({
    method: "get",
    path: "/api/v1/churches/{id}/invitations/unsent",
    tags: ["People"],
    summary: "How many people who had a login before the import are still to be invited",
    description: `${UNSENT}

Counts those that can be sent: of people without a login, with an e-mail and an active Link.`,
    security: authenticated,
    request: { params: churchParam },
    responses: { 200: json("Invitations still to be sent", unsentInvitationsSchema), ...unsentResponses },
});

registry.registerPath({
    method: "post",
    path: "/api/v1/churches/{id}/invitations/send-unsent",
    tags: ["People"],
    summary: "Invite everyone who had a login before the import",
    description: `${UNSENT}

Sends every one left, in the background, outside the inviter's hourly limit. Once an hour for each Church; with no one left
to invite it answers \`0\` and spends nothing.`,
    security: authenticated,
    request: { params: churchParam },
    responses: { 202: json("Invitations queued", unsentInvitationsSchema), ...unsentResponses },
});

registry.registerPath({
    method: "delete",
    path: `${base}/{personId}/invitation`,
    tags: ["People"],
    summary: "Cancel a Person's Invitation",
    description: `${INVITATION}

Cancels the Person's Invitation, whatever its state: its link stops working. Changing the Person's e-mail or
deactivating them cancels it too; one not sent yet survives a new e-mail, which it then goes to.`,
    security: authenticated,
    request: { params: personParams },
    responses: {
        204: { description: "Invitation cancelled" },
        ...common,
        403: error("Not one of the Church's administrators (`church:manage-people`), or an API key without the write scope"),
        404: notFound("or INVITATION_NOT_FOUND: the Person has no Invitation in this Church"),
    },
});

registry.registerPath({
    method: "get",
    path: `${base}/{personId}/export`,
    tags: ["Privacy"],
    summary: "Export everything the Church holds about a Person",
    description:
        "Church administrators only, including their API keys. Neither Ministry leaders nor the Instance administrator may export. Identity, this Church’s Link and Ministries, consent, Guardian, Invitation, private notes and audit history (names and changed field names, never values). Inactive people included. Every export is audited; ten exports per actor per hour shared across UI, sessions and API keys.",
    security: authenticated,
    request: { params: personParams },
    responses: {
        200: json("Private JSON download", churchDataBlockSchema),
        401: common[401],
        403: error("Not one of the Church’s administrators, or an API key without read scope"),
        404: notFound("PERSON_NOT_FOUND"),
        429: common[429],
    },
});
