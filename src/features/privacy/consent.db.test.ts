import { queuedEmails } from "@test/db/emails";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { type Person, listPersonsQuery, personCountsQuery } from "@/features/persons/schemas";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { db } from "@/lib/db";
import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { getPerson, recordEmailChange, registerPerson, updatePerson, listPersons, countPersons } from "@/features/persons/service";
import {
    apiKeyActorFor,
    createChurchRow,
    instanceAdministrator,
    linkLogin,
    ministryRow,
    personsWithoutLogin,
    queuedJobs,
    regularLogin,
} from "@test/db/factories";
import {
    previewConsentRecipients,
    requestAllConsent,
    resendPendingConsent,
    runConsentRequests,
    runConsentRecipientRequests,
    saveNoticeDraft,
    copyConsentLink,
    publishNotice,
    requestConsent,
    getConsentPage,
    giveConsent,
    refuseConsent,
} from "./service";

async function setup() {
    const church = await createChurchRow({ defaultLanguage: "en" });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: "Privacy contact", email: "privacy@example.com" } });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    await publishNotice(context, {});
    return { church, admin, context };
}

describe("Consent requests", () => {
    it("automatically requests consent on registration and records the notice the person gives consent to", async () => {
        const { context } = await setup();
        const person = await registerPerson(context, { name: "Maria", email: "maria@example.com" });
        expect(person.consent?.state).toBe("pending");
        const emails = await queuedEmails();
        const email = emails.find((email) => email.template === "consent-request");
        expect(email).toMatchObject({ to: "maria@example.com", locale: "en" });
        if (!email || email.template !== "consent-request") throw new Error("Consent request missing");
        const token = email.props.url.split("/").at(-1)!;
        expect((await getConsentPage(null, token, "en")).notice.version).toBe(1);
        const result = await giveConsent(null, token, { language: "en", version: 1 });
        expect(result.manageToken).toBeTruthy();
        expect((await getPerson(context, person.id)).consent).toMatchObject({
            state: "given",
            version: 1,
            language: "en",
            channel: "email",
            givenBy: "person",
        });
        await expect(getConsentPage(null, token, "en")).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
        await expect(requestConsent(context, person.id)).rejects.toMatchObject({ code: "CONSENT_ALREADY_GIVEN" });
    });
});

it("an answer to a notice published again meanwhile is refused, and counts for the new one once it is read", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, { name: "Reading", email: "reading@example.com" });
    const token = (await queuedEmails())
        .find((e) => e.template === "consent-request")!
        .props.url.split("/")
        .at(-1)!;
    const read = (await getConsentPage(null, token, "en")).notice;
    await publishNotice(context, { summary: "Another contact" });

    const stale = { language: read.language, version: read.version };
    await expect(giveConsent(null, token, stale)).rejects.toMatchObject({ status: 409, code: "CONSENT_NOTICE_CHANGED" });
    await expect(refuseConsent(null, token, stale)).rejects.toMatchObject({ status: 409, code: "CONSENT_NOTICE_CHANGED" });
    expect(await getPerson(context, person.id)).toMatchObject({ active: true, consent: { state: "pending" } });

    const { version } = (await getConsentPage(null, token, "en")).notice;
    await giveConsent(null, token, { language: "en", version });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", version: 2 });
});

it("resending kills the old link and expiry is reported without changing the stored state", async () => {
    const { context } = await setup();
    const p = await registerPerson(context, { name: "Pending", email: "pending@example.com" });
    const first = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    await requestConsent(context, p.id);
    const last = (await queuedEmails()).filter((e) => e.template === "consent-request").at(-1)!;
    await expect(getConsentPage(null, first.props.url.split("/").at(-1)!, "en")).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    await db.link.updateMany({ where: { personId: p.id }, data: { consentExpiresAt: new Date(Date.now() - 1000) } });
    expect((await getPerson(context, p.id)).consent?.state).toBe("expired");
    await expect(getConsentPage(null, last.props.url.split("/").at(-1)!, "en")).rejects.toMatchObject({ code: "CONSENT_LINK_EXPIRED" });
});
it("refusing ends roles and Invitations but keeps serving; reactivating asks again", async () => {
    const { context, church } = await setup();
    const p = await registerPerson(context, { name: "Refuses", email: "refuses@example.com" });
    const email = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    const token = email.props.url.split("/").at(-1)!;
    await refuseConsent(null, token, { version: 1, language: "en" });
    expect(await getPerson(context, p.id)).toMatchObject({
        active: false,
        deactivationCause: "consentRefused",
        consent: { state: "refused" },
    });
    await updatePerson(context, p.id, { active: true });
    expect((await getPerson(context, p.id)).consent?.state).toBe("pending");
    expect((await queuedEmails()).filter((e) => e.template === "consent-request")).toHaveLength(2);
    expect(await db.link.count({ where: { churchId: church.id, personId: p.id } })).toBe(1);
});
it("automatic requests wait for publication, require consent and a recipient, and skip Invitations", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    expect((await registerPerson(context, { name: "Off", email: "off@example.com" })).consent?.state).toBe("notRequested");
    await updateChurch(admin.actor, church.id, { requireConsent: true });
    expect(await queuedEmails()).toHaveLength(0);
    expect((await registerPerson(context, { name: "Phone", phone: "+5511999990000" })).consent?.state).toBe("notRequested");
    expect((await registerPerson(context, { name: "Invited", email: "invited@example.com", invite: true })).consent?.state).toBe(
        "notRequested",
    );
    const unpublished = await createChurchRow();
    await linkLogin(admin.login, unpublished, { churchAdministrator: true });
    const other = await resolveChurchContext(admin.actor, { id: unpublished.id });
    const p = await registerPerson(other, { name: "Waiting", email: "waiting@example.com" });
    await expect(requestConsent(other, p.id)).rejects.toMatchObject({ code: "PRIVACY_NOTICE_REQUIRED" });
    expect((await queuedEmails()).filter((e) => e.template === "consent-request")).toHaveLength(0);
});
it("only Church administrators send, with API keys allowed; no API key answers", async () => {
    const { context, church, admin } = await setup();
    const p = await registerPerson(context, { name: "Key", email: "key@example.com" });
    const key = apiKeyActorFor(admin.login);
    await requestConsent(await resolveChurchContext(key, { id: church.id }), p.id);
    const email = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    const token = email.props.url.split("/").at(-1)!;
    await expect(getConsentPage(key, token)).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
    await expect(giveConsent(key, token, { language: "en", version: 1 })).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
    const outsider = await regularLogin();
    await linkLogin(outsider.login, church);
    await expect(requestConsent(await resolveChurchContext(outsider.actor, { id: church.id }), p.id)).rejects.toMatchObject({
        status: 403,
    });
});
it("a sender's 31st request is rate limited across session and API key calls", async () => {
    const { context, church, admin } = await setup();
    const p = await registerPerson(context, { name: "Rate", email: "rate@example.com" });
    const keyContext = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
    for (let n = 1; n < 30; n++) await requestConsent(n % 2 ? context : keyContext, p.id);
    await expect(requestConsent(keyContext, p.id)).rejects.toMatchObject({ status: 429 });
});
it("the last active administrator cannot refuse, and the link remains usable", async () => {
    const { context, admin } = await setup();
    await requestConsent(context, admin.login.personId);
    const copied = await copyConsentLink(context, admin.login.personId);
    const token = copied.url.split("/").at(-1)!;
    await expect(refuseConsent(null, token, { language: "en", version: 1 })).rejects.toMatchObject({ code: "LAST_CHURCH_ADMINISTRATOR" });
    expect((await getConsentPage(null, token)).state).toBe("pending");
});

it("changing a pending recipient kills the former request even with automatic requests off", async () => {
    const { context, church, admin } = await setup();
    const p = await registerPerson(context, { name: "Changed", email: "old@example.com" });
    const email = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    await updatePerson(context, p.id, { email: "new@example.com" });
    await expect(getConsentPage(null, email.props.url.split("/").at(-1)!)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    expect((await queuedEmails()).filter((e) => e.template === "consent-request").at(-1)).toMatchObject({
        to: "new@example.com",
    });
});
it("an administrator's deactivation keeps consent proof and a missing recipient cannot be sent to", async () => {
    const { context } = await setup();
    const p = await registerPerson(context, { name: "Proof", email: "proof@example.com" });
    const email = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    await giveConsent(null, email.props.url.split("/").at(-1)!, { language: "en", version: 1 });
    const proof = (await getPerson(context, p.id)).consent;
    await updatePerson(context, p.id, { active: false });
    await updatePerson(context, p.id, { active: true });
    expect((await getPerson(context, p.id)).consent).toEqual(proof);
    const phoneOnly = await registerPerson(context, { name: "Phone", phone: "+5511988884444" });
    await expect(requestConsent(context, phoneOnly.id)).rejects.toMatchObject({ code: "CONSENT_RECIPIENT_REQUIRED" });
});

it("copying records the copier's channel without killing the e-mailed request", async () => {
    const { context } = await setup();
    const p = await registerPerson(context, { name: "Copied", email: "copied@example.com" });
    const email = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    const copied = await copyConsentLink(context, p.id);
    expect((await getConsentPage(null, email.props.url.split("/").at(-1)!)).state).toBe("pending");
    const token = copied.url.split("/").at(-1)!;
    await giveConsent(null, token, { language: "en", version: 1 });
    expect((await getPerson(context, p.id)).consent?.channel).toBe(`link:${context.link!.id}`);
    const audit = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "consent.link-copy" }));
    expect(audit.data[0]).toMatchObject({
        entityId: p.id,
        metadata: { channel: `link:${context.link!.id}`, copierLinkId: context.link!.id },
    });
});
it("copying starts a request for someone with only a phone, even with automatic requests off", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    const p = await registerPerson(context, { name: "Phone only", phone: "+5511977775555" });
    const copied = await copyConsentLink(context, p.id);
    expect((await getConsentPage(null, copied.url.split("/").at(-1)!)).state).toBe("pending");
    expect((await queuedEmails()).filter((e) => e.template === "consent-request")).toHaveLength(0);
});

it("leaders see and request consent only for their Ministries' people and themselves, without proof details", async () => {
    const { context, church } = await setup();
    const leader = await regularLogin();
    const link = await linkLogin(leader.login, church);
    const ministry = await ministryRow(church, "Music");
    await db.ministryLeader.create({ data: { ministryId: ministry.id, linkId: link.id } });
    const inside = await registerPerson(context, { name: "Inside", email: "inside@example.com", ministryIds: [ministry.id] });
    const outside = await registerPerson(context, { name: "Outside", email: "outside@example.com" });
    const reader = await resolveChurchContext(leader.actor, { id: church.id });
    expect((await getPerson(reader, inside.id)).consent).toEqual({
        state: "pending",
        sentAt: expect.any(Date),
        expiresAt: expect.any(Date),
    });
    expect((await getPerson(reader, outside.id)).consent).toBeUndefined();
    const sent = await requestConsent(reader, inside.id);
    expect(sent).not.toHaveProperty("version");
    await expect(requestConsent(reader, outside.id)).rejects.toMatchObject({ status: 403 });
    await expect(copyConsentLink(reader, outside.id)).rejects.toMatchObject({ status: 403 });
    expect((await copyConsentLink(reader, leader.login.personId)).url).toContain("/consent/");
    const query = listPersonsQuery.parse({ filter: "consent-pending" });
    expect((await listPersons(reader, query)).data.map((p) => p.id).sort()).toEqual([inside.id, leader.login.personId].sort());
    expect((await countPersons(reader, personCountsQuery.parse({})))["consent-pending"]).toBe(2);
});

it("bulk requests queue only eligible active people, are limited per Church and remain idempotent on job retries", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    const a = await registerPerson(context, { name: "Unrequested", email: "bulk-a@example.com" });
    const b = await registerPerson(context, { name: "Expired", email: "bulk-b@example.com" });
    const current = await registerPerson(context, { name: "Pending", email: "bulk-c@example.com" });
    await requestConsent(context, b.id);
    await requestConsent(context, current.id);
    await db.link.updateMany({ where: { personId: b.id }, data: { consentExpiresAt: new Date(Date.now() - 1000) } });
    await registerPerson(context, { name: "Phone", phone: "+5511988899999" });
    const inactive = await registerPerson(context, { name: "Inactive", email: "bulk-inactive@example.com" });
    await updatePerson(context, inactive.id, { active: false });
    const result = await requestAllConsent(context);
    expect(result.count).toBe(3); // The administrator, a and b; current has a working request already.
    const [job] = await queuedJobs("privacy.consent-requests");
    expect(job).toMatchObject({ churchId: church.id, userId: admin.login.id });
    if (!job) throw new Error("Bulk request job missing");
    await runConsentRequests(job);
    expect((await getPerson(context, a.id)).consent?.state).toBe("pending");
    const after = await queuedEmails();
    await runConsentRequests(job);
    expect(await queuedEmails()).toEqual(after);
    // Everyone was asked: asking again finds no one. One more person waits for the hour to be over
    const keyContext = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
    expect(await requestAllConsent(keyContext)).toEqual({ count: 0 });
    await db.link.updateMany({ where: { personId: b.id }, data: { consentExpiresAt: new Date(Date.now() - 1000) } });
    await expect(requestAllConsent(keyContext)).rejects.toMatchObject({ status: 429 });
});

describe("resending the pending requests", () => {
    /** Who a resend can mean: asked with a link that works, whose link expired, whose link stayed at the source, and never asked. */
    async function withPendingPeople() {
        const { context, admin, church } = await setup();
        await updateChurch(admin.actor, church.id, { requireConsent: false });
        const register = (name: string) => registerPerson(context, { name, email: `${name.toLowerCase()}@example.com` });
        const working = await register("Working");
        const expired = await register("Expired");
        const imported = await register("Imported");
        const inactive = await register("Inactive");
        const unasked = await register("Unasked");
        const given = await register("Given");
        for (const { id } of [working, expired, imported, inactive]) await requestConsent(context, id);
        await db.link.updateMany({ where: { personId: expired.id }, data: { consentExpiresAt: new Date(Date.now() - 1000) } });
        await db.link.updateMany({ where: { personId: { in: [imported.id, inactive.id] } }, data: { consentNonce: null } });
        await db.link.updateMany({
            where: { personId: inactive.id },
            data: { active: false, deactivatedAt: new Date(), deactivationCause: "administrator" },
        });
        await db.link.updateMany({ where: { personId: given.id }, data: { consentState: "given", consentDate: new Date() } });
        return { context, admin, church, working, expired, imported, unasked };
    }
    const requestedTo = async () => (await queuedEmails()).filter(({ template }) => template === "consent-request").map(({ to }) => to);

    it("reaches only who was asked and has no link that works, with one that does", async () => {
        const { context, admin, church, working, expired, imported, unasked } = await withPendingPeople();
        const before = await requestedTo();
        const nonceOf = async ({ id }: Person) => (await db.link.findFirstOrThrow({ where: { personId: id } })).consentNonce;
        const kept = await nonceOf(working);

        expect(await resendPendingConsent(context)).toEqual({ count: 2 });
        const [job] = await queuedJobs("privacy.consent-requests");
        await runConsentRequests(job);

        expect((await requestedTo()).slice(before.length).toSorted()).toEqual(["expired@example.com", "imported@example.com"]);
        expect(await nonceOf(working)).toBe(kept);
        expect((await getPerson(context, unasked.id)).consent?.state).toBe("notRequested");
        const email = (await queuedEmails()).findLast(({ to }) => to === "imported@example.com");
        const token = (email as { props: { url: string } }).props.url.split("/").at(-1)!;
        expect((await getConsentPage(null, token)).person.name).toBe("Imported");
        expect((await getPerson(context, imported.id)).consent?.state).toBe("pending");
        const entries = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "consent.resend-pending" }));
        expect(entries.data).toMatchObject([{ user: { id: admin.login.id }, entityId: church.id, metadata: { count: 2 } }]);

        // Run again, or asked again within the hour, it reaches no one twice
        const sent = await requestedTo();
        await runConsentRequests(job);
        expect(await requestedTo()).toEqual(sent);
        expect(await resendPendingConsent(context)).toEqual({ count: 0 });
        await db.link.updateMany({ where: { personId: expired.id }, data: { consentNonce: null } });
        await expect(resendPendingConsent(context)).rejects.toMatchObject({ status: 429 });
        await db.link.updateMany({ where: { personId: expired.id }, data: { consentNonce: "works" } });
        // Sending to all has an hour of its own, and finds these answered for
        expect((await requestAllConsent(context)).count).toBe(2); // The administrator and Unasked.
    });

    it("spends nothing of the hour when it finds no one", async () => {
        const { context } = await setup();
        expect(await resendPendingConsent(context)).toEqual({ count: 0 });
        const person = await registerPerson(context, { name: "Later", email: "later@example.com" });
        await requestConsent(context, person.id);
        await db.link.updateMany({ where: { personId: person.id }, data: { consentNonce: null } });
        expect(await resendPendingConsent(context)).toEqual({ count: 1 });
    });

    it.each([
        { scope: "all", send: requestAllConsent, before: 4 },
        { scope: "resend", send: resendPendingConsent, before: 2 },
    ] as const)("counts who $scope reaches, and sends nothing once one more person joined them", async ({ scope, send, before }) => {
        const { context, working } = await withPendingPeople();
        const shown = await previewConsentRecipients(context, scope);
        expect(shown.count).toBe(before);
        const sent = await requestedTo();

        await db.link.updateMany({ where: { personId: working.id }, data: { consentNonce: null } });
        await expect(send(context, shown.digest)).rejects.toMatchObject({ status: 412, code: "STALE_RESOURCE" });
        expect(await queuedJobs("privacy.consent-requests")).toEqual([]);
        expect(await requestedTo()).toEqual(sent);

        // The refusal spent nothing of the hour: the new number goes out
        const now = await previewConsentRecipients(context, scope);
        expect(now.count).toBe(before + 1);
        expect(await send(context, now.digest)).toEqual({ count: before + 1 });
    });

    it("is included in sending to all, which asks the others too", async () => {
        const { context } = await withPendingPeople();
        expect((await requestAllConsent(context)).count).toBe(4); // The administrator, Expired, Imported and Unasked.
    });

    it("is the Church administrators' alone, from a session", async () => {
        const { context, admin, church } = await withPendingPeople();
        const instance = await instanceAdministrator();
        const theirs = await resolveChurchContext(instance.actor, { id: church.id });
        await expect(resendPendingConsent(theirs)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
        const key = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
        await expect(resendPendingConsent(key)).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
        expect(await resendPendingConsent(context)).toEqual({ count: 2 });
    });
});

it("an automatic-send failure rolls registration back instead of leaving an unannounced Person", async () => {
    const { context } = await setup();
    const p = await registerPerson(context, { name: "Budget", email: "budget@example.com" });
    for (let n = 1; n < 30; n++) await requestConsent(context, p.id);
    await expect(registerPerson(context, { name: "Never registered", email: "rollback@example.com" })).rejects.toMatchObject({
        status: 429,
    });
    expect((await listPersons(context, listPersonsQuery.parse({ search: "Never registered" }))).pagination.total).toBe(0);
});
it("a verified login e-mail change invalidates the former consent link and requests the new recipient", async () => {
    const { context, church } = await setup();
    const owner = await regularLogin({ email: "old-login@example.com" });
    await linkLogin(owner.login, church);
    await requestConsent(context, owner.login.personId);
    const old = await copyConsentLink(context, owner.login.personId);
    expect((await getConsentPage(null, old.url.split("/").at(-1)!)).state).toBe("pending");
    await db.user.update({ where: { id: owner.login.id }, data: { email: "new-login@example.com" } });
    await recordEmailChange(owner.login.id);
    await expect(getConsentPage(null, old.url.split("/").at(-1)!)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    const [job] = await queuedJobs("privacy.consent-recipient");
    if (!job) throw new Error("Recipient renewal job missing");
    await runConsentRecipientRequests(job);
    expect((await queuedEmails()).at(-1)).toMatchObject({ template: "consent-request", to: "new-login@example.com" });
    const emails = await queuedEmails();
    await runConsentRecipientRequests(job);
    expect(await queuedEmails()).toEqual(emails);
});
it("consent readers use explicit language, login preference, browser language and then Church default", async () => {
    const { context } = await setup();
    await saveNoticeDraft(context, { texts: { "pt-BR": "<p>Aviso em português.</p>", "es-419": "<p>Aviso en español.</p>" } });
    await publishNotice(context, { summary: "Added Portuguese and Spanish translations." });
    const p = await registerPerson(context, { name: "Language", email: "language@example.com" });
    const email = (await queuedEmails()).find((e) => e.template === "consent-request")!;
    const token = email.props.url.split("/").at(-1)!;
    expect((await getConsentPage(null, token, undefined, "pt-BR,pt;q=0.9")).notice.language).toBe("pt-BR");
    const reader = await regularLogin();
    await db.user.update({ where: { id: reader.login.id }, data: { locale: "es-419" } });
    expect((await getConsentPage(reader.actor, token, undefined, "pt-BR")).notice.language).toBe("es-419");
    expect((await getConsentPage(reader.actor, token, "en", "pt-BR")).notice.language).toBe("en");
    expect((await getConsentPage(null, token)).notice.language).toBe("en");
    expect((await getPerson(context, p.id)).consent?.state).toBe("pending");
});
it("manual requests and copied first links announce the public Person contract and audit the notice version", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    const endpoint = await createWebhookEndpoint(context, {
        url: "https://hooks.example.com/consent",
        description: null,
        events: ["person.updated"],
    });
    const a = await registerPerson(context, { name: "Manual", email: "manual@example.com", notes: "Private note" });
    const b = await registerPerson(context, { name: "Copied", phone: "+5511999995555" });
    await requestConsent(context, a.id);
    await copyConsentLink(context, b.id);
    const deliveries = await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}));
    expect(deliveries.data).toHaveLength(2);
    expect(JSON.stringify(deliveries.data)).not.toContain("Private note");
    expect(JSON.stringify(deliveries.data)).toContain('"state":"pending"');
    const audit = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "consent.request" }));
    expect(audit.data[0]?.metadata).toMatchObject({ channel: "email", version: 1 });
});
it("large bulk sends use bounded resumable jobs and send once to each eligible recipient", async () => {
    const { context, church } = await setup();
    await personsWithoutLogin(
        church,
        Array.from({ length: 120 }, (_, n) => ({ name: `Bulk ${n}`, email: `large-${n}@example.com` })),
    );
    expect((await requestAllConsent(context)).count).toBe(121);
    const [first] = await queuedJobs("privacy.consent-requests");
    if (!first) throw new Error("Bulk job missing");
    await runConsentRequests(first);
    const initial = await queuedEmails();
    expect(initial.length).toBeGreaterThan(0);
    expect(initial.length).toBeLessThan(121);
    let processed = 1;
    for (;;) {
        const jobs = await queuedJobs("privacy.consent-requests");
        const next = jobs[processed++];
        if (!next) break;
        await runConsentRequests(next);
    }
    expect(await queuedEmails()).toHaveLength(121);
    await runConsentRequests(first);
    expect(await queuedEmails()).toHaveLength(121);
});

it("a stale bulk job without a snapshot cannot request unmarked people", async () => {
    const { context, church, admin } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    const person = await registerPerson(context, { name: "Unmarked", email: "unmarked@example.com" });
    await runConsentRequests({ churchId: church.id, userId: admin.login.id, personIds: [person.id] });
    expect(await queuedEmails()).toHaveLength(0);
});

it("asks the Guardian in the minor's language (as every Notification), records their answer and keeps it until the unmarked person answers", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, {
        name: "Child",
        email: "child@example.com",
        language: "pt-BR",
        invite: true,
        guardian: { name: "Parent", email: "parent@example.com" },
    });
    const request = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    expect(request).toMatchObject({ to: "parent@example.com", locale: "pt-BR", props: { name: "Child", minor: true } });
    const token = request.props.url.split("/").at(-1)!;
    expect(await getConsentPage(null, token)).toMatchObject({ minor: true, person: { name: "Child" } });
    await expect(giveConsent(null, token, { version: 1, language: "en" })).rejects.toMatchObject({
        code: "GUARDIAN_CONFIRMATION_REQUIRED",
    });
    await giveConsent(null, token, { version: 1, language: "en", guardianConfirmed: true });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", givenBy: "guardian" });
    await updatePerson(context, person.id, { guardian: null });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", givenBy: "guardian" });
    const requests = (await queuedEmails()).filter((job) => job.template === "consent-request");
    expect(requests.at(-1)?.to).toBe("child@example.com");
    const renewalCopy = await copyConsentLink(context, person.id);
    expect(await getConsentPage(null, renewalCopy.url.split("/").at(-1)!)).toMatchObject({ minor: false });
    await giveConsent(null, requests.at(-1)!.props.url.split("/").at(-1)!, { version: 1, language: "en" });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", givenBy: "person" });
});

it("resets proof when marking or changing a Guardian, resends pending contact changes and preserves given contact changes", async () => {
    const { context, church } = await setup();
    const person = await registerPerson(context, { name: "Initially adult", email: "adult@example.com" });
    const first = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    const tokenOf = (url: string) => url.split("/").at(-1)!;
    await giveConsent(null, tokenOf(first.props.url), { language: "en", version: 1 });
    await updatePerson(context, person.id, { guardian: { name: "First Guardian", email: "first@example.com" } });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "pending", date: null, givenBy: null });
    const requests = async () => (await queuedEmails()).filter((job) => job.template === "consent-request");
    const oldRequest = (await requests()).at(-1)!;
    await updatePerson(context, person.id, { guardian: { name: "First Guardian", email: "updated@example.com" } });
    await expect(getConsentPage(null, tokenOf(oldRequest.props.url))).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    const latest = (await requests()).at(-1)!;
    expect(latest.to).toBe("updated@example.com");
    await giveConsent(null, tokenOf(latest.props.url), { language: "en", version: 1, guardianConfirmed: true });
    await updatePerson(context, person.id, { guardian: { name: "First Guardian", email: "again@example.com" } });
    expect((await getPerson(context, person.id)).consent?.state).toBe("given");
    await updatePerson(context, person.id, { guardian: { name: "Second Guardian", email: "second@example.com" } });
    expect((await getPerson(context, person.id)).consent?.state).toBe("pending");
    await updateChurch(context.actor, church.id, { requireConsent: false });
    const minor = await registerPerson(context, {
        name: "Bulk minor",
        guardian: { name: "Bulk Guardian", email: "bulk.guardian@example.com" },
    });
    await requestAllConsent(context);
    const [job] = await queuedJobs("privacy.consent-requests");
    await runConsentRequests(job);
    expect((await getPerson(context, minor.id)).consent?.state).toBe("pending");
    expect((await requests()).find((job) => job.to === "bulk.guardian@example.com")).toMatchObject({ props: { minor: true } });
});

it("defers a changed Guardian's request while inactive and sends it when reactivated", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, { name: "Child", guardian: { name: "First Guardian", email: "first@example.com" } });
    const first = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    await giveConsent(null, first.props.url.split("/").at(-1)!, { language: "en", version: 1, guardianConfirmed: true });
    await updatePerson(context, person.id, { active: false });
    await updatePerson(context, person.id, { guardian: { name: "New Guardian", email: "new@example.com" } });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toHaveLength(1);
    await updatePerson(context, person.id, { active: true });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toHaveLength(2);
    expect((await queuedEmails()).filter((job) => job.template === "consent-request").at(-1)).toMatchObject({
        to: "new@example.com",
    });
    expect((await getPerson(context, person.id)).consent?.state).toBe("pending");
});

it("defers an unmarked inactive minor's own request and preserves the Guardian's proof until they answer", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, {
        name: "Former minor",
        email: "own@example.com",
        guardian: { name: "Guardian", email: "guardian@example.com" },
    });
    const first = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    await giveConsent(null, first.props.url.split("/").at(-1)!, { language: "en", version: 1, guardianConfirmed: true });
    await updatePerson(context, person.id, { active: false });
    await updatePerson(context, person.id, { guardian: null });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toHaveLength(1);
    await updatePerson(context, person.id, { active: true });
    const requests = (await queuedEmails()).filter((job) => job.template === "consent-request");
    expect(requests).toHaveLength(2);
    expect(requests.at(-1)).toMatchObject({ to: "own@example.com" });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", givenBy: "guardian" });
    await giveConsent(null, requests.at(-1)!.props.url.split("/").at(-1)!, { language: "en", version: 1 });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", givenBy: "person" });
});

it("requests the person's own consent after inactive unmarking even when no Guardian proof existed and automatic requests are off", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    const person = await registerPerson(context, {
        name: "Former minor",
        email: "own@example.com",
        guardian: { name: "Guardian", email: "guardian@example.com" },
    });
    await updatePerson(context, person.id, { active: false });
    await updatePerson(context, person.id, { guardian: null });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toHaveLength(0);
    await updatePerson(context, person.id, { active: true });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toEqual([
        expect.objectContaining({ to: "own@example.com" }),
    ]);
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "pending", givenBy: null });
});

it("starts a usable request when unmarking a phone-only person without earlier consent", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    const person = await registerPerson(context, {
        name: "Phone-only",
        phone: "+5511999988888",
        guardian: { name: "Guardian", email: "guardian@example.com" },
    });
    expect((await updatePerson(context, person.id, { guardian: null })).consent?.state).toBe("pending");
    const copied = await copyConsentLink(context, person.id);
    expect(await getConsentPage(null, copied.url.split("/").at(-1)!)).toMatchObject({ minor: false, state: "pending" });
});

it("renews the former minor's own request after a contact change without dropping the Guardian's proof", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, {
        name: "Former minor",
        email: "old@example.com",
        guardian: { name: "Guardian", email: "guardian@example.com" },
    });
    const first = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    await giveConsent(null, first.props.url.split("/").at(-1)!, { language: "en", version: 1, guardianConfirmed: true });
    await updatePerson(context, person.id, { guardian: null });
    const previous = (await queuedEmails()).filter((job) => job.template === "consent-request").at(-1)!;
    await updatePerson(context, person.id, { email: "new@example.com" });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request").at(-1)).toMatchObject({
        to: "new@example.com",
    });
    await expect(getConsentPage(null, previous.props.url.split("/").at(-1)!)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", givenBy: "guardian" });
});

it("renews a former minor's own request after a verified login e-mail change while the Guardian's proof stands", async () => {
    const { context, church } = await setup();
    const owner = await regularLogin({ email: "old-login@example.com" });
    await linkLogin(owner.login, church);
    await updatePerson(context, owner.login.personId, { guardian: { name: "Guardian", email: "guardian@example.com" } });
    const first = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    await giveConsent(null, first.props.url.split("/").at(-1)!, { language: "en", version: 1, guardianConfirmed: true });
    await updatePerson(context, owner.login.personId, { guardian: null });
    const previous = await copyConsentLink(context, owner.login.personId);
    expect((await getConsentPage(null, previous.url.split("/").at(-1)!)).state).toBe("pending");
    // The verified address is written by Better Auth before it calls the hook.
    await db.user.update({ where: { id: owner.login.id }, data: { email: "new-login@example.com" } });
    await recordEmailChange(owner.login.id);
    await expect(getConsentPage(null, previous.url.split("/").at(-1)!)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    const [job] = await queuedJobs("privacy.consent-recipient");
    expect(job).toBeDefined();
    await runConsentRecipientRequests(job!);
    expect((await queuedEmails()).filter((job) => job.template === "consent-request").at(-1)).toMatchObject({
        to: "new-login@example.com",
    });
    expect((await getPerson(context, owner.login.personId)).consent).toMatchObject({ state: "given", givenBy: "guardian" });
});

it("a queued login-recipient renewal leaves a newly recorded Guardian's request intact", async () => {
    const { context, church } = await setup();
    const owner = await regularLogin({ email: "old-login@example.com" });
    await linkLogin(owner.login, church);
    await requestConsent(context, owner.login.personId);
    await db.user.update({ where: { id: owner.login.id }, data: { email: "new-login@example.com" } });
    await recordEmailChange(owner.login.id);
    const [job] = await queuedJobs("privacy.consent-recipient");
    if (!job) throw new Error("Recipient renewal job missing");
    await updatePerson(context, owner.login.personId, { guardian: { name: "Guardian", phone: "+5511999990000" } });
    const copied = await copyConsentLink(context, owner.login.personId);
    await expect(runConsentRecipientRequests(job)).resolves.toBeUndefined();
    expect(await getConsentPage(null, copied.url.split("/").at(-1)!)).toMatchObject({ minor: true, state: "pending" });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toHaveLength(1);
});

it("defers a pending Guardian contact change until reactivation without sending to the old contact again", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, { name: "Child", guardian: { name: "Guardian", email: "old-guardian@example.com" } });
    await updatePerson(context, person.id, { active: false });
    await updatePerson(context, person.id, { guardian: { name: "Guardian", email: "new-guardian@example.com" } });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toHaveLength(1);
    await updatePerson(context, person.id, { active: true });
    expect((await queuedEmails()).filter((job) => job.template === "consent-request")).toEqual([
        expect.objectContaining({ to: "old-guardian@example.com" }),
        expect.objectContaining({ to: "new-guardian@example.com" }),
    ]);
});
