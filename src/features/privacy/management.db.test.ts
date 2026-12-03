import { queuedEmails } from "@/test/db/emails";
import { expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { getPerson, registerPerson, updatePerson } from "@/features/persons/service";
import { apiKeyActorFor, createChurchRow, linkLogin, regularLogin } from "@/test/db/factories";
import {
    getConsentManagement,
    getManagedData,
    giveConsent,
    publishNotice,
    removeManagedData,
    revokeConsent,
    refuseConsent,
} from "./service";

async function setup(guardian = false) {
    const church = await createChurchRow({ defaultLanguage: "en" });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    await publishNotice(context, {});
    const person = await registerPerson(context, {
        name: "Reader",
        email: "reader@example.com",
        notes: "Their Church notes",
        ...(guardian && { guardian: { name: "Guardian", email: "guardian@example.com" } }),
    });
    const request = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    const { manageToken } = await giveConsent(null, request.props.url.split("/").at(-1)!, {
        language: "en",
        version: 1,
        guardianConfirmed: guardian,
    });
    if (!manageToken) throw new Error("A Person without a login must receive a manage token");
    return { church, admin, context, person, manageToken };
}

it("reads proof, the consented and current notices and the complete data even after administrative deactivation", async () => {
    const { context, person, manageToken } = await setup();
    await publishNotice(context, { summary: "New notice" });
    await updatePerson(context, person.id, { active: false });
    expect(await getConsentManagement(null, manageToken)).toMatchObject({
        person: { name: "Reader" },
        consent: { state: "given", version: 1 },
        notice: { version: 2 },
        consentedNotice: { version: 1 },
    });
    expect(await getManagedData(null, manageToken)).toMatchObject({
        identity: { name: "Reader" },
        notes: "Their Church notes",
        link: { active: false },
    });
});

it("revokes immediately, keeps the data and invalidates every use of the manage link", async () => {
    const { context, person, manageToken } = await setup();
    await revokeConsent(null, manageToken);
    expect(await getPerson(context, person.id)).toMatchObject({
        active: false,
        deactivationCause: "consentRevoked",
        consent: { state: "revoked" },
    });
    await expect(getConsentManagement(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    await expect(getManagedData(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    await expect(removeManagedData(null, manageToken, { confirmation: context.church.name })).rejects.toMatchObject({ status: 404 });
});

it("requires the Church name and removes the Link and Church-owned Person, invalidating the token", async () => {
    const { context, person, manageToken, church } = await setup(true);
    await expect(removeManagedData(null, manageToken, { confirmation: person.name })).rejects.toMatchObject({
        code: "CONFIRMATION_MISMATCH",
    });
    await removeManagedData(null, manageToken, { confirmation: ` ${church.name} ` });
    await expect(getPerson(context, person.id)).rejects.toMatchObject({ status: 404 });
    await expect(getConsentManagement(null, manageToken)).rejects.toMatchObject({ status: 404 });
});

it("rejects forged tokens and API keys on every manage-token capability", async () => {
    const { manageToken, admin } = await setup();
    await expect(getConsentManagement(null, "forged")).rejects.toMatchObject({ status: 404 });
    const key = apiKeyActorFor(admin.login, ["read", "write"]);
    for (const action of [
        () => getConsentManagement(key, manageToken),
        () => getManagedData(key, manageToken),
        () => revokeConsent(key, manageToken),
        () => removeManagedData(key, manageToken, { confirmation: "ignored" }),
    ])
        await expect(action()).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
});

it("preserves the Guardian's token during renewal until the former minor answers", async () => {
    const { context, person, manageToken } = await setup(true);
    await updatePerson(context, person.id, { guardian: null });
    await updatePerson(context, person.id, { email: "new@example.com" });
    expect((await getConsentManagement(null, manageToken)).consent.givenBy).toBe("guardian");
    const request = (await queuedEmails()).filter((job) => job.template === "consent-request").at(-1)!;
    await giveConsent(null, request.props.url.split("/").at(-1)!, { language: "en", version: 1 });
    await expect(getConsentManagement(null, manageToken)).rejects.toMatchObject({ status: 404 });
});

it("a former minor's refusal invalidates the Guardian's existing token", async () => {
    const { context, person, manageToken } = await setup(true);
    await updatePerson(context, person.id, { guardian: null });
    const request = (await queuedEmails()).filter((job) => job.template === "consent-request").at(-1)!;
    await refuseConsent(null, request.props.url.split("/").at(-1)!, { language: "en", version: 1 });
    await expect(getConsentManagement(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
});
