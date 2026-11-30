import { db } from "@/lib/db";
import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { apiKeyActorFor, createChurchRow, linkLogin, queuedJobs, regularLogin } from "@/test/db/factories";
import { publishNotice, requestConsent, getConsentPage, giveConsent, refuseConsent } from "./service";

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
        const emails = await queuedJobs("email.send");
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

it("resending kills the old link and expiry is reported without changing the stored state", async () => {
    const { context } = await setup();
    const p = await registerPerson(context, { name: "Pending", email: "pending@example.com" });
    const first = (await queuedJobs("email.send")).find((e) => e.template === "consent-request")!;
    await requestConsent(context, p.id);
    const last = (await queuedJobs("email.send")).filter((e) => e.template === "consent-request").at(-1)!;
    await expect(getConsentPage(null, first.props.url.split("/").at(-1)!, "en")).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    await db.link.updateMany({ where: { personId: p.id }, data: { consentExpiresAt: new Date(Date.now() - 1000) } });
    expect((await getPerson(context, p.id)).consent?.state).toBe("expired");
    await expect(getConsentPage(null, last.props.url.split("/").at(-1)!, "en")).rejects.toMatchObject({ code: "CONSENT_LINK_EXPIRED" });
});
it("refusing ends roles and Invitations but keeps serving; reactivating asks again", async () => {
    const { context, church } = await setup();
    const p = await registerPerson(context, { name: "Refuses", email: "refuses@example.com" });
    const email = (await queuedJobs("email.send")).find((e) => e.template === "consent-request")!;
    const token = email.props.url.split("/").at(-1)!;
    await refuseConsent(null, token, { version: 1, language: "en" });
    expect(await getPerson(context, p.id)).toMatchObject({
        active: false,
        deactivationCause: "consentRefused",
        consent: { state: "refused" },
    });
    await updatePerson(context, p.id, { active: true });
    expect((await getPerson(context, p.id)).consent?.state).toBe("pending");
    expect((await queuedJobs("email.send")).filter((e) => e.template === "consent-request")).toHaveLength(2);
    expect(await db.link.count({ where: { churchId: church.id, personId: p.id } })).toBe(1);
});
it("automatic requests wait for publication, require consent and a recipient, and skip Invitations", async () => {
    const { context, admin, church } = await setup();
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    expect((await registerPerson(context, { name: "Off", email: "off@example.com" })).consent?.state).toBe("notRequested");
    await updateChurch(admin.actor, church.id, { requireConsent: true });
    expect(await queuedJobs("email.send")).toHaveLength(0);
    expect((await registerPerson(context, { name: "Phone", phone: "+5511999990000" })).consent?.state).toBe("notRequested");
    expect((await registerPerson(context, { name: "Invited", email: "invited@example.com", invite: true })).consent?.state).toBe(
        "notRequested",
    );
    const unpublished = await createChurchRow();
    await linkLogin(admin.login, unpublished, { churchAdministrator: true });
    const other = await resolveChurchContext(admin.actor, { id: unpublished.id });
    const p = await registerPerson(other, { name: "Waiting", email: "waiting@example.com" });
    await expect(requestConsent(other, p.id)).rejects.toMatchObject({ code: "PRIVACY_NOTICE_REQUIRED" });
    expect((await queuedJobs("email.send")).filter((e) => e.template === "consent-request")).toHaveLength(0);
});
it("only Church administrators send, with API keys allowed; no API key answers", async () => {
    const { context, church, admin } = await setup();
    const p = await registerPerson(context, { name: "Key", email: "key@example.com" });
    const key = apiKeyActorFor(admin.login);
    await requestConsent(await resolveChurchContext(key, { id: church.id }), p.id);
    const email = (await queuedJobs("email.send")).find((e) => e.template === "consent-request")!;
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
    const email = (await queuedJobs("email.send")).find((e) => e.template === "consent-request")!;
    const token = email.props.url.split("/").at(-1)!;
    await expect(refuseConsent(null, token, { language: "en", version: 1 })).rejects.toMatchObject({ code: "LAST_CHURCH_ADMINISTRATOR" });
    expect((await getConsentPage(null, token)).state).toBe("pending");
});

it("changing a pending recipient kills the former request even with automatic requests off", async () => {
    const { context, church, admin } = await setup();
    const p = await registerPerson(context, { name: "Changed", email: "old@example.com" });
    const email = (await queuedJobs("email.send")).find((e) => e.template === "consent-request")!;
    await updateChurch(admin.actor, church.id, { requireConsent: false });
    await updatePerson(context, p.id, { email: "new@example.com" });
    await expect(getConsentPage(null, email.props.url.split("/").at(-1)!)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    expect((await queuedJobs("email.send")).filter((e) => e.template === "consent-request").at(-1)).toMatchObject({
        to: "new@example.com",
    });
});
it("an administrator's deactivation keeps consent proof and a missing recipient cannot be sent to", async () => {
    const { context } = await setup();
    const p = await registerPerson(context, { name: "Proof", email: "proof@example.com" });
    const email = (await queuedJobs("email.send")).find((e) => e.template === "consent-request")!;
    await giveConsent(null, email.props.url.split("/").at(-1)!, { language: "en", version: 1 });
    const proof = (await getPerson(context, p.id)).consent;
    await updatePerson(context, p.id, { active: false });
    await updatePerson(context, p.id, { active: true });
    expect((await getPerson(context, p.id)).consent).toEqual(proof);
    const phoneOnly = await registerPerson(context, { name: "Phone", phone: "+5511988884444" });
    await expect(requestConsent(context, phoneOnly.id)).rejects.toMatchObject({ code: "EMAIL_REQUIRED" });
});
