import { queuedEmails } from "@/test/db/emails";
import { expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { getPerson, updatePerson } from "@/features/persons/service";
import { apiKeyActorFor, createChurchRow, linkLogin, regularLogin } from "@/test/db/factories";
import {
    listMyChurches,
    getMyChurch,
    leaveChurch,
    revokeOwnConsent,
    publishNotice,
    giveOwnConsent,
    giveConsent,
    getConsentManagement,
    getOwnConsentPrompt,
} from "./service";
import { paginationQuery } from "@/lib/api/pagination";

async function setup() {
    const church = await createChurchRow({ defaultLanguage: "en" });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    await updateChurch(admin.actor, church.id, { dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" } });
    const context = await resolveChurchContext(admin.actor, { id: church.id });
    await publishNotice(context, {});
    const own = await regularLogin();
    await linkLogin(own.login, church);
    return { church, context, own, admin };
}

it("lists active and inactive Links with consent and reads only the session's own complete Church data", async () => {
    const { church, context, own, admin } = await setup();
    const second = await createChurchRow({ name: "Another Church" });
    await linkLogin(own.login, second, { active: false });
    await updatePerson(context, own.login.personId, { notes: "My private notes" });
    const list = await listMyChurches(own.actor, paginationQuery.parse({}));
    expect(list.pagination.total).toBe(2);
    expect(list.data).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                church: expect.objectContaining({ id: church.id }),
                active: true,
                consent: expect.objectContaining({ state: "notRequested" }),
            }),
            expect.objectContaining({ church: expect.objectContaining({ id: second.id }), active: false }),
        ]),
    );
    expect(await getMyChurch(own.actor, church.id)).toMatchObject({
        data: { personId: own.login.personId, notes: "My private notes" },
        notice: { version: 1 },
    });
    expect((await getMyChurch(admin.actor, church.id)).data.notes).toBeNull();
    const stranger = await regularLogin();
    await expect(getMyChurch(stranger.actor, church.id)).rejects.toMatchObject({ status: 404 });
});

it("revokes with the session, invalidates access, and can leave an inactive Link with the Church name", async () => {
    const { own, church, context } = await setup();
    await giveOwnConsent(own.actor, church.id, { language: "en", version: 1 });
    await revokeOwnConsent(own.actor, church.id);
    expect((await getMyChurch(own.actor, church.id)).data).toMatchObject({
        link: { active: false, deactivationCause: "consentRevoked" },
        consent: { state: "revoked" },
    });
    await expect(leaveChurch(own.actor, church.id, { confirmation: "wrong" })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    await leaveChurch(own.actor, church.id, { confirmation: church.name });
    await expect(getPerson(context, own.login.personId)).rejects.toMatchObject({ status: 404 });
    expect((await listMyChurches(own.actor, paginationQuery.parse({}))).data).toEqual([]);
});

it("protects minors, the last active administrator, and every self-service operation from API keys", async () => {
    const { own, admin, church, context } = await setup();
    await updatePerson(context, own.login.personId, { guardian: { name: "Guardian", email: "guardian@example.com" } });
    await expect(leaveChurch(own.actor, church.id, { confirmation: church.name })).rejects.toMatchObject({
        code: "GUARDIAN_HOLDS_CONSENT",
    });
    await expect(revokeOwnConsent(own.actor, church.id)).rejects.toMatchObject({ code: "GUARDIAN_HOLDS_CONSENT" });
    await giveOwnConsent(admin.actor, church.id, { language: "en", version: 1 });
    await expect(leaveChurch(admin.actor, church.id, { confirmation: church.name })).rejects.toMatchObject({
        code: "LAST_CHURCH_ADMINISTRATOR",
    });
    await expect(revokeOwnConsent(admin.actor, church.id)).rejects.toMatchObject({ code: "LAST_CHURCH_ADMINISTRATOR" });
    const key = apiKeyActorFor(own.login);
    for (const run of [
        () => listMyChurches(key, paginationQuery.parse({})),
        () => getMyChurch(key, church.id),
        () => leaveChurch(key, church.id, { confirmation: church.name }),
        () => revokeOwnConsent(key, church.id),
    ])
        await expect(run()).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
});

it("a former minor answers in My Churches while the Guardian's token remains valid until that answer", async () => {
    const { own, context, church } = await setup();
    await updatePerson(context, own.login.personId, { guardian: { name: "Guardian", email: "guardian@example.com" } });
    const request = (await queuedEmails()).find((job) => job.template === "consent-request")!;
    const { manageToken } = await giveConsent(null, request.props.url.split("/").at(-1)!, {
        language: "en",
        version: 1,
        guardianConfirmed: true,
    });
    if (!manageToken) throw new Error("Guardian manage token missing");
    await updatePerson(context, own.login.personId, { guardian: null });
    expect((await getMyChurch(own.actor, church.id)).actions.answerConsent).toBe(true);
    expect((await getConsentManagement(null, manageToken)).consent.givenBy).toBe("guardian");
    expect(await getOwnConsentPrompt(await resolveChurchContext(own.actor, { id: church.id }))).not.toBeNull();
    await giveOwnConsent(own.actor, church.id, { language: "en", version: 1 });
    expect((await getMyChurch(own.actor, church.id)).data.consent).toMatchObject({ givenBy: "person", channel: "app" });
    await expect(getConsentManagement(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
});
