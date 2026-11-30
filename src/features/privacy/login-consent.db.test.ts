import { expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import {
    acceptInvitation,
    getInvitationByToken,
    getPerson,
    registerPerson,
    updatePerson,
    sendInvitation,
} from "@/features/persons/service";
import { apiKeyActorFor, createChurchRow, linkLogin, queuedJobs, regularLogin } from "@/test/db/factories";
import { giveOwnConsent, refuseOwnConsent, getOwnConsentPrompt, publishNotice, giveConsent, getConsentManagement } from "./service";

async function setup(published = true) {
    const church = await createChurchRow({ defaultLanguage: "en" });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    if (published) await publishNotice(context, {});
    return { church, admin, context };
}

it("shows the notice on the Invitation and accepting records consent in the same Church", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, { name: "Invitee", email: "invitee@example.com", invite: true });
    const job = (await queuedJobs("email.send")).find((job) => job.template === "church-invite")!;
    const token = job.props.url.split("/").at(-1)!;
    expect(await getInvitationByToken(token)).toMatchObject({ notice: { version: 1, dataProtectionContact: { name: "Privacy desk" } } });
    await acceptInvitation(null, token, { password: "a-long-password" });
    expect((await getPerson(context, person.id)).consent).toMatchObject({
        state: "given",
        channel: "invitation",
        givenBy: "person",
        version: 1,
    });
});

it("prompts active logins after publication, records app consent and protects the last administrator", async () => {
    const { context, church, admin } = await setup(false);
    expect(await getOwnConsentPrompt(context)).toBeNull();
    await publishNotice(context, {});
    expect(await getOwnConsentPrompt(context)).toMatchObject({ notice: { version: 1 } });
    await expect(refuseOwnConsent(admin.actor, church.id, { version: 1, language: "en" })).rejects.toMatchObject({
        code: "LAST_CHURCH_ADMINISTRATOR",
    });
    await giveOwnConsent(admin.actor, church.id, { version: 1, language: "en" });
    expect(await getOwnConsentPrompt(context)).toBeNull();
    expect((await getPerson(context, admin.login.personId)).consent).toMatchObject({ state: "given", channel: "app" });
});

it("refuses another login's Link, API keys and a minor's self-consent", async () => {
    const { context, church, admin } = await setup();
    const other = await regularLogin();
    await expect(giveOwnConsent(other.actor, church.id, { version: 1, language: "en" })).rejects.toMatchObject({ status: 404 });
    const key = apiKeyActorFor(admin.login);
    await expect(giveOwnConsent(key, church.id, { version: 1, language: "en" })).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
    await updatePerson(context, admin.login.personId, { guardian: { name: "Guardian", email: "guardian@example.com" } });
    for (const answer of [giveOwnConsent, refuseOwnConsent])
        await expect(answer(admin.actor, church.id, { version: 1, language: "en" })).rejects.toMatchObject({
            code: "GUARDIAN_HOLDS_CONSENT",
        });
});

it("existing logins accept into their own identity and receive My Churches instead of a manage token", async () => {
    const { context, church } = await setup();
    const own = await regularLogin({ email: "existing@example.com" });
    await registerPerson(context, { name: "Church name", email: own.login.email, invite: true });
    const job = (await queuedJobs("email.send")).find((job) => job.template === "church-invite")!;
    await acceptInvitation(own.actor, job.props.url.split("/").at(-1)!, {});
    expect((await getPerson(context, own.login.personId)).consent).toMatchObject({ state: "given", channel: "invitation" });
    const confirmation = (await queuedJobs("email.send")).find((job) => job.template === "consent-confirmation")!;
    expect(confirmation.props.url).toContain(`/settings/churches/${church.id}`);
});

it("acceptance before publication, a minor and already-given consent preserve the existing state", async () => {
    const { context } = await setup(false);
    const before = await registerPerson(context, { name: "Before notice", email: "before@example.com", invite: true });
    const inviteToken = async () =>
        (await queuedJobs("email.send"))
            .filter((job) => job.template === "church-invite")
            .at(-1)!
            .props.url.split("/")
            .at(-1)!;
    await acceptInvitation(null, await inviteToken(), { password: "a-long-password" });
    expect((await getPerson(context, before.id)).consent?.state).toBe("notRequested");
    await publishNotice(context, {});
    const child = await registerPerson(context, {
        name: "Minor invitee",
        email: "minor@example.com",
        invite: true,
        guardian: { name: "Guardian", email: "guardian@example.com" },
    });
    await acceptInvitation(null, await inviteToken(), { password: "a-long-password" });
    expect((await getPerson(context, child.id)).consent).toMatchObject({ state: "pending", givenBy: null });
    const consentJob = (await queuedJobs("email.send")).find(
        (job) => job.template === "consent-request" && job.to === "guardian@example.com",
    );
    expect(consentJob).toBeDefined();
});

it("a stale Invitation notice cannot become consent to a different version", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, { name: "Stale reader", email: "stale@example.com", invite: true });
    const job = (await queuedJobs("email.send")).find((job) => job.template === "church-invite")!;
    await publishNotice(context, { summary: "Changed text" });
    await expect(
        acceptInvitation(null, job.props.url.split("/").at(-1)!, { password: "a-long-password", consent: { version: 1, language: "en" } }),
    ).rejects.toMatchObject({ code: "CONSENT_NOTICE_CHANGED" });
    expect((await getPerson(context, person.id)).hasLogin).toBe(false);
});

it("taking a login preserves already-given proof but invalidates the adult's old private manage link", async () => {
    const { context } = await setup();
    const person = await registerPerson(context, { name: "Already consented", email: "already@example.com" });
    const request = (await queuedJobs("email.send")).find((job) => job.template === "consent-request")!;
    const { manageToken } = await giveConsent(null, request.props.url.split("/").at(-1)!, { version: 1, language: "en" });
    if (!manageToken) throw new Error("Manage token missing");
    await sendInvitation(context, person.id, {});
    const invitation = (await queuedJobs("email.send")).find((job) => job.template === "church-invite")!;
    await acceptInvitation(null, invitation.props.url.split("/").at(-1)!, { password: "a-long-password" });
    expect((await getPerson(context, person.id)).consent).toMatchObject({ state: "given", channel: "email" });
    await expect(getConsentManagement(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
});
