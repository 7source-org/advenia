import { administeredChurch, apiKeyActorFor, linkLogin, regularLogin } from "@test/db/factories";
import { describe, expect, it } from "vitest";
import { registerPerson, updateMyProfile } from "@/features/persons/service";
import { getPreferences, updatePreferences } from "@/features/preferences/service";
import { db } from "@/lib/db";
import { stopRemindersToken } from "@/features/notifications/stop-token";
import { confirmWhatsAppOptOut, getWhatsAppOptOut } from "./service";
import { whatsAppOptOutToken } from "./opt-out-token";

describe("WhatsApp channel preferences", () => {
    it("resolves defaults for existing logins and keeps an explicit choice across Churches", async () => {
        const { actor, login } = await regularLogin();
        const first = await administeredChurch();
        const second = await administeredChurch();
        await linkLogin(login, first.church);
        await linkLogin(login, second.church);
        expect(await getPreferences(actor)).toMatchObject({ receiveEmail: true, receiveWhatsApp: false });
        await updateMyProfile(actor, { phone: "+254700223344" });
        expect(await getPreferences(actor)).toMatchObject({ receiveEmail: true, receiveWhatsApp: true });
        expect(await updatePreferences(actor, { receiveEmail: false, receiveWhatsApp: false })).toMatchObject({
            receiveEmail: false,
            receiveWhatsApp: false,
        });
        await updateMyProfile(actor, { phone: "+254700334455" });
        expect(await getPreferences(actor)).toMatchObject({ receiveEmail: false, receiveWhatsApp: false });
        const keyActor = apiKeyActorFor(login);
        expect(await getPreferences(keyActor)).not.toHaveProperty("receiveWhatsApp");
        await expect(updatePreferences(keyActor, { receiveWhatsApp: true })).rejects.toMatchObject({ code: "SESSION_REQUIRED" });
    });

    it("stops only the phone-only Person proved by the token, with an explicit, repeatable confirmation", async () => {
        const { context } = await administeredChurch({ country: "KE", defaultLanguage: "en" });
        const sharedPhone = "+254700987654";
        const first = await registerPerson(context, { name: "Pat", phone: sharedPhone });
        const second = await registerPerson(context, { name: "Sam", phone: sharedPhone, confirmDuplicate: true });
        const token = whatsAppOptOutToken(first.id);

        await expect(getWhatsAppOptOut(null, token)).resolves.toMatchObject({
            language: "en",
            person: { name: "Pat" },
            receiveWhatsApp: true,
        });
        await expect(getWhatsAppOptOut(null, token)).resolves.toMatchObject({ receiveWhatsApp: true });
        await expect(confirmWhatsAppOptOut(null, stopRemindersToken(first.id))).rejects.toMatchObject({ status: 404 });
        await expect(confirmWhatsAppOptOut(null, token.replace(first.id, second.id))).rejects.toMatchObject({ status: 404 });
        await expect(confirmWhatsAppOptOut(null, token)).resolves.toMatchObject({ receiveWhatsApp: false });
        await expect(confirmWhatsAppOptOut(null, token)).resolves.toMatchObject({ receiveWhatsApp: false });
        await expect(getWhatsAppOptOut(null, whatsAppOptOutToken(second.id))).resolves.toMatchObject({ receiveWhatsApp: true });
    });
});

it("keeps the explicit opt-out available when the Person no longer has a phone", async () => {
    const { context } = await administeredChurch({ country: "KE", defaultLanguage: "en" });
    const person = await registerPerson(context, { name: "Pat", email: "pat@example.com" });
    const token = whatsAppOptOutToken(person.id);
    await expect(getWhatsAppOptOut(null, token)).resolves.toMatchObject({ receiveWhatsApp: false, optedOut: false });
    await expect(confirmWhatsAppOptOut(null, token)).resolves.toMatchObject({ receiveWhatsApp: false, optedOut: true });
});

it("resolves the same Guardian default in the session and the scoped view", async () => {
    const { actor, login } = await regularLogin();
    const first = await administeredChurch();
    const second = await administeredChurch();
    await linkLogin(login, first.church);
    const guarded = await linkLogin(login, second.church);
    await db.link.update({ where: { id: guarded.id }, data: { guardianName: "Guardian", guardianEmail: "guardian@example.com" } });
    await updateMyProfile(actor, { phone: "+254700223344" });
    expect(await getPreferences(actor)).toMatchObject({ receiveWhatsApp: false });
    expect(await getWhatsAppOptOut(null, whatsAppOptOutToken(login.personId))).toMatchObject({ receiveWhatsApp: false });
});
