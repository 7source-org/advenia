import { describe, expect, it } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { registerPerson } from "@/features/persons/service";
import { giveOwnConsent, publishNotice, requestConsent, runNoticeChangeMailing } from "@/features/privacy/service";
import { db } from "@/lib/db";
import { administeredChurch, queuedJobs } from "@/test/db/factories";
import { captureEmails, dispatchAndDeliver, loginIn } from "@/test/db/notifications";
import { myNotificationsQuery } from "./schemas";
import { countUnreadNotifications, listMyNotifications } from "./service";

const { sent } = captureEmails();

const page = myNotificationsQuery.parse({});

/** A Church (pt-BR) requiring Consent with its Privacy notice published, and a login linked to it writing in English. */
async function consentChurch() {
    const { church, context } = await administeredChurch({ name: "Hope Church" });
    await updateChurch(context.actor, church.id, {
        requireConsent: true,
        dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
    });
    const refreshed = await resolveChurchContext(context.actor, { id: church.id });
    await publishNotice(refreshed, {});
    const lia = await loginIn(church, "Lia", "lia@example.com");
    return { church, context: refreshed, lia };
}

/** The recorded outcome of each e-mail sent about this Person, by address. */
async function deliveriesOf(personId: string) {
    const rows = await db.notificationDelivery.findMany({
        where: { notification: { personId }, channel: "email" },
        select: { address: true, status: true, recipient: true, notification: { select: { kind: true } } },
        orderBy: { createdAt: "asc" },
    });
    return rows.map(({ address, status, recipient, notification }) => ({ kind: notification.kind, address, status, recipient }));
}

describe("Consent and Privacy notice as Notifications", () => {
    it("puts a login's Consent request in the bell and records its e-mail as sent, with the page unchanged", async () => {
        const { church, context, lia } = await consentChurch();
        await requestConsent(context, lia.person.id);
        expect(await dispatchAndDeliver()).toEqual(["sent"]);

        const [email] = sent;
        expect(email!.to).toBe("lia@example.com");
        expect(email!.subject).toBe("Hope Church: your consent");
        expect(email!.text).toContain(`/settings/churches/${church.id}`);
        expect(await deliveriesOf(lia.person.id)).toEqual([
            { kind: "consentRequest", address: "lia@example.com", status: "sent", recipient: "person" },
        ]);

        expect(await countUnreadNotifications(lia.actor)).toEqual({ unread: 1 });
        const { data } = await listMyNotifications(lia.actor, page);
        expect(data).toMatchObject([{ kind: "consentRequest", church: { id: church.id, name: "Hope Church" }, assignments: [] }]);
    });

    it("sends a Person without a login their Consent link by e-mail only, in their language", async () => {
        const { context } = await consentChurch();
        const ana = await registerPerson(context, { name: "Ana", email: "ana@example.com", language: "es-419" });
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent[0]!.subject).toBe("Hope Church: tu consentimiento");
        expect(sent[0]!.text).toMatch(/\/consent\/[\w.-]+/);
        expect(await deliveriesOf(ana.id)).toEqual([
            { kind: "consentRequest", address: "ana@example.com", status: "sent", recipient: "person" },
        ]);
        expect(await db.notification.count({ where: { personId: ana.id, userId: { not: null } } })).toBe(0);
    });

    it("asks a minor's Guardian in the minor's language, without an in-app copy for the minor", async () => {
        const { context } = await consentChurch();
        const child = await registerPerson(context, {
            name: "Child",
            language: "en",
            guardian: { name: "Parent", email: "parent@example.com" },
        });
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent[0]!.to).toBe("parent@example.com");
        expect(sent[0]!.text).toContain("Guardian of Child");
        expect(await deliveriesOf(child.id)).toEqual([
            { kind: "consentRequest", address: "parent@example.com", status: "sent", recipient: "guardian" },
        ]);
    });

    it("confirms a login's Consent in the bell and by e-mail", async () => {
        const { church, lia } = await consentChurch();
        await giveOwnConsent(lia.actor, church.id, { language: "pt-BR", version: 1 });
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent[0]!.subject).toBe("Hope Church: consent recorded");
        const { data } = await listMyNotifications(lia.actor, page);
        expect(data).toMatchObject([{ kind: "consentConfirmation", church: { id: church.id } }]);
    });

    it("tells those who consented that the Privacy notice changed, with its summary in the bell", async () => {
        const { church, context, lia } = await consentChurch();
        await giveOwnConsent(lia.actor, church.id, { language: "pt-BR", version: 1 });
        await dispatchAndDeliver();
        sent.length = 0;

        await publishNotice(context, { summary: "A clearer retention period" });
        for (const mailing of await queuedJobs("privacy.notice-changed")) await runNoticeChangeMailing(mailing);
        // The Church's administrator never consented: only Lia hears of it
        expect(await dispatchAndDeliver()).toEqual(["sent"]);
        expect(sent[0]!.to).toBe("lia@example.com");
        expect(sent[0]!.subject).toBe("Hope Church's privacy notice changed");
        expect(sent[0]!.text).toContain("A clearer retention period");
        expect((await deliveriesOf(lia.person.id)).at(-1)).toEqual({
            kind: "privacyNotice",
            address: "lia@example.com",
            status: "sent",
            recipient: "person",
        });
        const { data } = await listMyNotifications(lia.actor, page);
        expect(data[0]).toMatchObject({ kind: "privacyNotice", summary: "A clearer retention period" });
    });
});
