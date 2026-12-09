import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import { managedPerson, publishedNotice } from "@test/db/privacy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type ChurchContext, resolveChurchContext, updateChurch } from "@/features/churches/service";
import { whatsAppRecipients } from "@/features/notifications/whatsapp-recipient";
import { effectiveIdentity, registerPerson, updateMyProfile, updatePerson } from "@/features/persons/service";
import { updateChurchWhatsAppSettings, updateEvolutionSettings, updateMetaSettings } from "@/features/whatsapp/service";
import { db } from "@/lib/db";
import { requestOutbound } from "@/lib/webhooks/http";
import {
    authorizeManagedWhatsApp,
    authorizeOwnWhatsApp,
    copyConsentLink,
    getConsentPage,
    getManagedWhatsAppAuthorization,
    getOwnWhatsAppAuthorization,
    getPersonWhatsAppAuthorization,
    getRequestedWhatsAppAuthorization,
    authorizeRequestedWhatsApp,
    giveConsent,
    recordWhatsAppAuthorization,
    removePerson,
    requestConsent,
} from "./service";

vi.mock(import("@/lib/webhooks/http"), async (original) => ({ ...(await original()), requestOutbound: vi.fn() }));

const ownPhone = "+5511973214455";
const newPhone = "+5511962227788";
const guardianPhone = "+5511944332211";

beforeEach(async () => {
    vi.mocked(requestOutbound).mockReset();
    // The Meta sender check when enabling: the only provider call these rules make
    vi.mocked(requestOutbound).mockResolvedValue({
        status: 200,
        body: JSON.stringify({ id: "2000002", display_phone_number: "+1 555 0100" }),
    });
    const { actor } = await instanceAdministrator();
    await updateMetaSettings(actor, {
        enabled: true,
        businessAccountId: "1000001",
        phoneNumberId: "2000002",
        accessToken: "sample-access-token",
        appSecret: "sample-app-secret",
        verifyToken: "sample-verify-token",
    });
    await updateEvolutionSettings(actor, { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "sample-key" });
});

/** A Church whose administrator selected the provider; Require consent as given. */
async function church(provider: "meta" | "evolution", { requireConsent = false } = {}) {
    const row = await createChurchRow({ defaultLanguage: "en" });
    const admin = await regularLogin();
    await linkLogin(admin.login, row, { churchAdministrator: true });
    const context = await resolveChurchContext(admin.actor, { id: row.id });
    await updateChurch(admin.actor, row.id, { requireConsent });
    await updateChurchWhatsAppSettings(context, { provider });
    if (requireConsent) await publishedNotice(context);
    return resolveChurchContext(admin.actor, { id: row.id });
}

/** Where WhatsApp goes now for this Person in this Church: the check queued sends repeat before going out. */
async function reached(context: ChurchContext, personId: string) {
    const identity = (await effectiveIdentity(personId))!;
    return (await whatsAppRecipients(db, context.church.id, [identity])).get(personId) ?? [];
}

const authorize = { recipient: "person", authorized: true } as const;
const withdraw = { recipient: "person", authorized: false } as const;

describe("Meta WhatsApp authorization by Link and number", () => {
    it("covers only the authorized Link and number, even with one shared sender", async () => {
        const first = await church("meta");
        const second = await church("meta");
        const evolution = await church("evolution");
        const member = await regularLogin();
        for (const context of [first, second, evolution]) await linkLogin(member.login, context.church);
        await updateMyProfile(member.actor, { phone: ownPhone });
        const personId = member.login.personId;

        expect(await reached(first, personId)).toEqual([]);
        // EvolutionAPI needs no provider authorization
        expect(await reached(evolution, personId)).toEqual([{ recipient: "person", phone: ownPhone }]);

        const granted = await authorizeOwnWhatsApp(member.actor, first.church.id, authorize);
        expect(granted).toMatchObject({
            required: true,
            destinations: [{ recipient: "person", numberEnding: "4455", authorized: true, grantedBy: "person" }],
        });
        expect(await reached(first, personId)).toEqual([{ recipient: "person", phone: ownPhone }]);
        expect(await reached(second, personId)).toEqual([]);
        expect(await getOwnWhatsAppAuthorization(member.actor, second.church.id)).toMatchObject({
            destinations: [{ authorized: false, authorizedAt: null }],
        });

        // A new number needs its own authorization; the old one never carries over
        await updateMyProfile(member.actor, { phone: newPhone });
        expect(await reached(first, personId)).toEqual([]);
        expect(await getOwnWhatsAppAuthorization(member.actor, first.church.id)).toMatchObject({
            destinations: [{ numberEnding: "7788", authorized: false }],
        });
        await authorizeOwnWhatsApp(member.actor, first.church.id, authorize);
        expect(await reached(first, personId)).toEqual([{ recipient: "person", phone: newPhone }]);

        await authorizeOwnWhatsApp(member.actor, first.church.id, withdraw);
        expect(await reached(first, personId)).toEqual([]);
        // An opt-out still wins over an authorization
        await authorizeOwnWhatsApp(member.actor, first.church.id, authorize);
        await db.person.update({ where: { id: personId }, data: { receiveWhatsApp: false } });
        expect(await reached(first, personId)).toEqual([]);

        await expect(authorizeOwnWhatsApp({ ...member.actor, via: "apiKey" }, first.church.id, authorize)).rejects.toMatchObject({
            code: "SESSION_REQUIRED",
        });
        const outsider = await regularLogin();
        await expect(authorizeOwnWhatsApp(outsider.actor, first.church.id, authorize)).rejects.toMatchObject({ status: 404 });
        const audits = await db.auditLog.findMany({
            where: { churchId: first.church.id, action: { startsWith: "person.whatsapp-authoriz" } },
            select: { action: true, metadata: true },
        });
        expect(audits.map(({ action }) => action)).toEqual(
            expect.arrayContaining(["person.whatsapp-authorized", "person.whatsapp-authorization-withdrawn"]),
        );
        expect(JSON.stringify(audits)).not.toMatch(/4455|7788/);
    });

    it("lets the Guardian authorize the minor's and their own numbers through the manage link", async () => {
        const context = await church("meta", { requireConsent: true });
        const { person, manageToken } = await managedPerson(context, {
            name: "Young Singer",
            phone: ownPhone,
            guardian: { name: "Parent", phone: guardianPhone, email: "parent@example.com" },
        });
        expect(await getManagedWhatsAppAuthorization(null, manageToken)).toEqual({
            required: true,
            destinations: [
                { recipient: "person", numberEnding: "4455", authorized: false, authorizedAt: null, grantedBy: null },
                { recipient: "guardian", numberEnding: "2211", authorized: false, authorizedAt: null, grantedBy: null },
            ],
        });
        await expect(authorizeManagedWhatsApp(null, manageToken, authorize)).rejects.toMatchObject({
            code: "GUARDIAN_CONFIRMATION_REQUIRED",
        });
        const login = await regularLogin();
        await expect(authorizeManagedWhatsApp({ ...login.actor, via: "apiKey" }, manageToken, authorize)).rejects.toMatchObject({
            code: "SESSION_REQUIRED",
        });
        for (const recipient of ["person", "guardian"] as const)
            await authorizeManagedWhatsApp(null, manageToken, { recipient, authorized: true, guardianConfirmed: true });
        await db.link.updateMany({ where: { personId: person.id }, data: { whatsAppToMinor: true, whatsAppToGuardian: true } });
        expect(await reached(context, person.id)).toEqual([
            { recipient: "person", phone: ownPhone },
            { recipient: "guardian", phone: guardianPhone },
        ]);
        await authorizeManagedWhatsApp(null, manageToken, { recipient: "person", authorized: false, guardianConfirmed: true });
        expect(await reached(context, person.id)).toEqual([{ recipient: "guardian", phone: guardianPhone }]);

        // A new Guardian starts with nothing authorized, and the former Guardian's link no longer works
        await updatePerson(context, person.id, { guardian: { name: "Other Parent", phone: guardianPhone, email: "other@example.com" } });
        expect(await reached(context, person.id)).toEqual([]);
        await expect(getManagedWhatsAppAuthorization(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
        expect(await getPersonWhatsAppAuthorization(context, person.id)).toMatchObject({
            destinations: [{ authorized: false }, { authorized: false }],
        });
    });

    it("lets Church administrators record an earlier authorization only while Require consent is off", async () => {
        const context = await church("meta");
        const person = await registerPerson(context, { name: "Phone Only", phone: ownPhone });
        const staff = await regularLogin();
        await linkLogin(staff.login, context.church);
        const staffContext = await resolveChurchContext(staff.actor, { id: context.church.id });
        const input = { recipient: "person", authorizedAt: "2028-01-15", source: "Signed form at the 2028 retreat" } as const;
        await expect(recordWhatsAppAuthorization(staffContext, person.id, input)).rejects.toMatchObject({ status: 403 });
        await expect(
            recordWhatsAppAuthorization({ ...context, actor: { ...context.actor, via: "apiKey" } }, person.id, input),
        ).rejects.toMatchObject({
            code: "SESSION_REQUIRED",
        });
        await expect(recordWhatsAppAuthorization(context, person.id, { ...input, recipient: "guardian" })).rejects.toMatchObject({
            code: "WHATSAPP_DESTINATIONS_MINOR_ONLY",
        });

        expect(await recordWhatsAppAuthorization(context, person.id, input)).toMatchObject({
            destinations: [{ authorized: true, grantedBy: "administrator", authorizedAt: "2028-01-15T00:00:00.000Z" }],
        });
        expect(await reached(context, person.id)).toEqual([{ recipient: "person", phone: ownPhone }]);
        const audit = await db.auditLog.findFirst({
            where: { action: "person.whatsapp-authorized" },
            select: { metadata: true, userId: true },
        });
        expect(audit).toEqual({ userId: context.actor.userId, metadata: { via: "administrator", recipient: "person" } });

        await updateChurch(context.actor, context.church.id, { requireConsent: true });
        const strict = await resolveChurchContext(context.actor, { id: context.church.id });
        await expect(recordWhatsAppAuthorization(strict, person.id, input)).rejects.toMatchObject({
            code: "WHATSAPP_AUTHORIZATION_CONSENT_REQUIRED",
        });
    });

    it("offers the audited manual Consent link for a phone-only first request without authorization", async () => {
        const context = await church("meta", { requireConsent: true });
        const person = await registerPerson(context, { name: "Phone Only", phone: ownPhone });
        await expect(requestConsent(context, person.id)).rejects.toMatchObject({ status: 409, code: "CONSENT_MANUAL_LINK_REQUIRED" });
        expect(await db.notification.count({ where: { personId: person.id } })).toBe(0);

        const { url } = await copyConsentLink(context, person.id);
        expect(await db.auditLog.count({ where: { action: "consent.link-copy", entityId: person.id } })).toBe(1);
        // The request shows the Privacy notice, never Assignments; the Consent hold still applies
        const page = await getConsentPage(null, url.split("/").at(-1)!);
        expect(Object.keys(page).sort()).toEqual(["minor", "notice", "person", "state"]);
        expect(await reached(context, person.id)).toEqual([]);
    });

    it("never revives an earlier number's authorization when the number changes back", async () => {
        const context = await church("meta", { requireConsent: true });
        const member = await regularLogin();
        await linkLogin(member.login, context.church);
        await updateMyProfile(member.actor, { phone: ownPhone });
        await authorizeOwnWhatsApp(member.actor, context.church.id, authorize);
        await updateMyProfile(member.actor, { phone: newPhone });
        await updateMyProfile(member.actor, { phone: ownPhone });
        expect(await getOwnWhatsAppAuthorization(member.actor, context.church.id)).toMatchObject({
            destinations: [{ numberEnding: "4455", authorized: false }],
        });

        // The same for a number the Church edits: the Person's and the Guardian's
        const { person, manageToken } = await managedPerson(context, {
            name: "Young Reader",
            phone: "+5511955554444",
            guardian: { name: "Parent", phone: guardianPhone, email: "parent@example.com" },
        });
        for (const recipient of ["person", "guardian"] as const)
            await authorizeManagedWhatsApp(null, manageToken, { recipient, authorized: true, guardianConfirmed: true });
        await updatePerson(context, person.id, { phone: "+5511933336666" });
        await updatePerson(context, person.id, { phone: "+5511955554444" });
        const guardian = { name: "Parent", email: "parent@example.com" };
        await updatePerson(context, person.id, { guardian: { ...guardian, phone: "+5511922221111" } });
        await updatePerson(context, person.id, { guardian: { ...guardian, phone: guardianPhone } });
        expect(await getPersonWhatsAppAuthorization(context, person.id)).toMatchObject({
            destinations: [{ authorized: false }, { authorized: false }],
        });
    });

    it("lets the Consent request link authorize WhatsApp before, and apart from, the answer", async () => {
        const context = await church("meta", { requireConsent: true });
        const person = await registerPerson(context, { name: "Phone Only", phone: ownPhone });
        const token = (await copyConsentLink(context, person.id)).url.split("/").at(-1)!;
        expect(await getRequestedWhatsAppAuthorization(null, token)).toMatchObject({
            required: true,
            destinations: [{ recipient: "person", numberEnding: "4455", authorized: false }],
        });
        const login = await regularLogin();
        await expect(authorizeRequestedWhatsApp({ ...login.actor, via: "apiKey" }, token, authorize)).rejects.toMatchObject({
            code: "SESSION_REQUIRED",
        });
        expect(await authorizeRequestedWhatsApp(null, token, authorize)).toMatchObject({
            destinations: [{ authorized: true, grantedBy: "person" }],
        });
        // The Consent hold still applies until the Person answers
        expect(await reached(context, person.id)).toEqual([]);
        await giveConsent(null, token, { version: 1, language: "en" });
        expect(await reached(context, person.id)).toEqual([{ recipient: "person", phone: ownPhone }]);

        // A minor's request goes to the Guardian, who confirms each time
        const minor = await registerPerson(context, {
            name: "Young Member",
            phone: newPhone,
            guardian: { name: "Parent", phone: guardianPhone, email: "parent@example.com" },
        });
        const minorToken = (await copyConsentLink(context, minor.id)).url.split("/").at(-1)!;
        await expect(authorizeRequestedWhatsApp(null, minorToken, { recipient: "guardian", authorized: true })).rejects.toMatchObject({
            code: "GUARDIAN_CONFIRMATION_REQUIRED",
        });
        expect(
            await authorizeRequestedWhatsApp(null, minorToken, { recipient: "guardian", authorized: true, guardianConfirmed: true }),
        ).toMatchObject({ destinations: [{ authorized: false }, { authorized: true, grantedBy: "guardian" }] });
        await removePerson(context, minor.id, { confirmation: "Young Member" });
        await expect(getRequestedWhatsAppAuthorization(null, minorToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
    });

    it("erases the Link's authorization on Removal, and an older token cannot bring it back", async () => {
        const context = await church("meta", { requireConsent: true });
        const { person, manageToken } = await managedPerson(context, {
            name: "Phone Person",
            phone: ownPhone,
            email: "phone.person@example.com",
        });
        await authorizeManagedWhatsApp(null, manageToken, authorize);
        expect(await reached(context, person.id)).toHaveLength(1);
        await removePerson(context, person.id, { confirmation: "Phone Person" });
        expect(await db.whatsAppAuthorization.count()).toBe(0);
        await expect(authorizeManagedWhatsApp(null, manageToken, authorize)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });
        await expect(getManagedWhatsAppAuthorization(null, manageToken)).rejects.toMatchObject({ code: "CONSENT_LINK_NOT_FOUND" });

        const again = await registerPerson(context, { name: "Phone Person", phone: ownPhone, email: "phone.person@example.com" });
        expect(await getPersonWhatsAppAuthorization(context, again.id)).toMatchObject({ destinations: [{ authorized: false }] });
    });
});
