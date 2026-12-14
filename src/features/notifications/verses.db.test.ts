import { personWithoutLogin, queuedJobs } from "@test/db/factories";
import { at, captureEmails, loginIn, serviceFor } from "@test/db/notifications";
import { type ConnectedChurch, connectedChurch } from "@test/db/whatsapp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { updateMyProfile } from "@/features/persons/service";
import { confirmResponseLink } from "@/features/response-links/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { acceptSwap, createSwap } from "@/features/swaps/service";
import { PHRASES } from "@/features/welcome-phrases/phrases";
import { TRANSLATIONS } from "@/features/welcome-phrases/verses";
import type { Locale } from "@/i18n/config";
import { db } from "@/lib/db";
import type { JobPayloads } from "@/lib/jobs/definitions";
import { requestOutbound } from "@/lib/webhooks/http";
import { runDueReminders } from "./reminders";
import { NOTIFICATION_KINDS, type NotificationContent, myNotificationsQuery } from "./schemas";
import { deliverNotification, listMyNotifications, runDueNotifications } from "./service";

vi.mock("@/lib/webhooks/http", { spy: true });
const { sent, failing } = captureEmails();
const done = new Set<string>();

beforeEach(() => {
    vi.mocked(requestOutbound).mockReset();
    done.clear();
});

const PHONE = "+5511987654321";
const GUARDIAN_PHONE = "+5511944332211";
type Job = JobPayloads["notification.deliver"];

/** The deliveries queued and not run yet. */
const waiting = async (): Promise<Job[]> => (await queuedJobs("notification.deliver")).filter(({ deliveryId }) => !done.has(deliveryId));

async function deliverWaiting() {
    for (const job of await waiting()) {
        done.add(job.deliveryId);
        await deliverNotification(job);
    }
}

/** The verses of the app a text quotes, each with the subjects it may stand alone for and its reference. */
function versesIn(text: string, language: Locale) {
    const { abbreviation, verses } = TRANSLATIONS[language];
    return Object.entries(verses)
        .filter(([, verse]) => text.includes(verse.text))
        .map(([passage, verse]) => ({
            text: verse.text,
            reference: `${verse.reference} (${abbreviation})`,
            subjects: (["schedules", "swaps"] as const).filter((subject) =>
                PHRASES[subject].some((phrase) => phrase.standsAlone && phrase.passage === passage),
            ),
        }));
}

/** The only verse of a message, which must stand alone for the subject. */
function verseOf(text: string, language: Locale, subject: "schedules" | "swaps") {
    const [verse, ...others] = versesIn(text, language);
    expect(others).toEqual([]);
    expect(verse?.subjects).toContain(subject);
    return verse!;
}

const linesOf = (text: string) => text.split("\n").filter((line) => line.trim());

/** Told about an Assignment in each of three Ministries of one Service, with the token that answers each. */
async function servesInThree(state: ConnectedChurch, personId: string) {
    const choir = await createMinistry(state.context, { name: "Choir", icon: "users", description: null });
    const ministries = [choir.id, state.music.id, state.welcome.id];
    const service = await serviceFor(state.context, ministries, "2028-11-04");
    for (const ministryId of ministries) {
        const key = { serviceId: service.id, ministryId };
        await addAssignment(state.context, key, { personId, positionId: implicitPositionId(ministryId) });
        await publishSchedule(state.context, key);
    }
    at("2028-10-15T12:11:00Z");
    await runDueNotifications();
    await deliverWaiting();
    const tokens = [...sent[0]!.text.matchAll(/\/respond\/([\w.-]+)/g)].map(([, token]) => token!);
    expect(tokens).toHaveLength(3);
    return tokens;
}

/** Writes the 7-day reminder, without delivering it. */
async function remind(state: ConnectedChurch) {
    sent.length = 0;
    state.messages.length = 0;
    at("2028-10-28T12:00:00Z");
    expect(await runDueReminders()).toBe(1);
}

describe("The verse of a reminder", () => {
    it("ends the one of a Service whose Assignments are all confirmed, the same by e-mail and by WhatsApp", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { name: "Maria", email: "maria@example.com", phone: PHONE });
        for (const token of await servesInThree(state, person.id)) await confirmResponseLink(null, token, {});
        // The Schedule itself had none
        expect(sent.flatMap(({ text }) => versesIn(text, "pt-BR"))).toEqual([]);
        await remind(state);
        await deliverWaiting();

        const [email] = sent;
        const verse = verseOf(email!.text, "pt-BR", "schedules");
        // After the note, before the link that stops reminders, with the reference on a line of its own
        const lines = linesOf(email!.text);
        const place = lines.indexOf(verse.text);
        expect(lines.slice(place - 1, place + 3)).toEqual([
            expect.stringContaining("fuso"),
            verse.text,
            verse.reference,
            expect.stringContaining("/stop-reminders/"),
        ]);
        expect(email!.html).toMatch(new RegExp(`<(i|em)[^>]*>${verse.text.slice(0, 20)}`));

        const [message] = state.messages;
        const texts = linesOf(message!.text);
        const from = texts.indexOf(`_${verse.text}_`);
        expect(from).toBeGreaterThan(0);
        expect(message!.text).toContain(`_${verse.text}_\n${verse.reference}\n`);
        // The way out of reminders, the footer and the way out of WhatsApp stay last, in that order
        expect(texts.slice(from + 2).filter((line) => !/^-+$/.test(line))).toEqual([
            expect.stringContaining("/stop-reminders/"),
            expect.stringContaining("Central Church"),
            expect.stringContaining("/whatsapp-opt-out/"),
        ]);
        // Neither the phrase nor its emoji
        for (const { text, emoji } of PHRASES.schedules) {
            expect(email!.text + message!.text).not.toContain(text["pt-BR"]);
            expect(email!.text + message!.text).not.toContain(emoji);
        }
    });

    it("is left out with one of three still pending, also when it is confirmed before the message goes out", async () => {
        const state = await connectedChurch();
        const { person } = await personWithoutLogin(state.church, { name: "Maria", email: "maria@example.com", phone: PHONE });
        const [first, second, third] = await servesInThree(state, person.id);
        for (const token of [first!, second!]) await confirmResponseLink(null, token, {});
        await remind(state);
        await confirmResponseLink(null, third!, {});
        await deliverWaiting();

        expect(sent).toHaveLength(1);
        expect(state.messages).toHaveLength(1);
        expect(versesIn(sent[0]!.text + state.messages[0]!.text, "pt-BR")).toEqual([]);
    });

    it("is repeated by a second attempt and by the Guardian's copies, in the minor's language", async () => {
        const state = await connectedChurch();
        const { person, link } = await personWithoutLogin(state.church, {
            name: "Kid",
            email: "kid@example.com",
            phone: PHONE,
            language: "es-419",
        });
        await db.link.update({
            where: { id: link.id },
            data: {
                guardianName: "Parent",
                guardianEmail: "parent@example.com",
                guardianPhone: GUARDIAN_PHONE,
                whatsAppToMinor: true,
                whatsAppToGuardian: true,
            },
        });
        for (const token of await servesInThree(state, person.id)) await confirmResponseLink(null, token, {});
        await remind(state);

        // The e-mail provider refuses the first attempt of each copy
        failing.on = true;
        for (const job of await waiting()) await deliverNotification(job).catch(() => undefined);
        expect(sent).toEqual([]);
        failing.on = false;
        await deliverWaiting();

        expect(sent.map(({ to }) => to).toSorted()).toEqual(["kid@example.com", "parent@example.com"]);
        expect(state.messages.map(({ number }) => `+${number}`).toSorted()).toEqual([GUARDIAN_PHONE, PHONE].toSorted());
        const texts = [...sent, ...state.messages].map(({ text }) => verseOf(text, "es-419", "schedules").text);
        expect(new Set(texts).size).toBe(1);
    });
});

describe("The verse of an accepted request", () => {
    it.each(["swap", "handover"] as const)(
        "ends the message of an accepted %s, its Guardian's copy included, and no other",
        async (kind) => {
            const state = await connectedChurch();
            const { church, context, music, messages } = state;
            const alice = await loginIn(church, "Alice", "alice@example.com");
            const bob = await loginIn(church, "Bob", "bob@example.com");
            const lia = await loginIn(church, "Lia", "lia@example.com");
            await nameMinistryLeader(context, music.id, { personId: lia.person.id });
            await updateMyProfile(alice.actor, { phone: PHONE });
            for (const [{ person }, guardian] of [
                [alice, "alice-parent@example.com"],
                [bob, "bob-parent@example.com"],
            ] as const) {
                await addMinistryPerson(context, music.id, { personId: person.id });
                await db.link.update({
                    where: { personId_churchId: { personId: person.id, churchId: church.id } },
                    data: { guardianName: "Parent", guardianEmail: guardian, whatsAppToMinor: true },
                });
            }
            const published = async (personId: string, date: string) => {
                const key = { serviceId: (await serviceFor(context, [music.id], date)).id, ministryId: music.id };
                await addAssignment(context, key, { personId, positionId: implicitPositionId(music.id) });
                const schedule = await publishSchedule(context, key);
                return { id: schedule.positions[0]!.assignments[0]!.id, publishedAt: schedule.publishedAt!.toISOString() };
            };
            const hers = await published(alice.person.id, "2028-11-04");
            const his = await published(bob.person.id, "2028-11-11");
            const requester = { requesterAssignmentId: hers.id, requesterSchedulePublishedAt: hers.publishedAt, reason: null };
            const { id } = await createSwap(
                await resolveChurchContext(alice.actor, { id: church.id }),
                kind === "swap"
                    ? { kind, ...requester, targetAssignmentId: his.id, targetSchedulePublishedAt: his.publishedAt }
                    : { kind, ...requester, recipientPersonId: bob.person.id },
            );
            await deliverWaiting();
            expect(sent.length).toBeGreaterThan(0);
            expect(sent.flatMap(({ text }) => versesIn(text, "en"))).toEqual([]);

            sent.length = 0;
            await acceptSwap(await resolveChurchContext(bob.actor, { id: church.id }), id);
            await deliverWaiting();

            const to = (address: string) => sent.find((email) => email.to === address)!.text;
            const own = verseOf(to("alice@example.com"), "en", "swaps");
            expect(verseOf(to("alice-parent@example.com"), "en", "swaps")).toEqual(own);
            expect(messages).toHaveLength(1);
            expect(messages[0]!.text).toContain(`_${own.text}_\n${own.reference}\n`);
            // The Guardian of who accepted receives a Notification of its own, with a verse of its own
            verseOf(to("bob-parent@example.com"), "en", "swaps");
            // The leader, told that it was completed, none
            expect(versesIn(to("lia@example.com"), "en")).toEqual([]);

            // In the app and in the API it carries none
            const { data } = await listMyNotifications(alice.actor, myNotificationsQuery.parse({}));
            expect(data[0]).toMatchObject({ kind: "swapAccepted" });
            expect(versesIn(JSON.stringify(data), "en")).toEqual([]);
        },
    );
});

describe("Every kind of Notification", () => {
    it("states whether its message carries a verse: only the confirmed reminder and the accepted request do", async () => {
        const { church } = await connectedChurch();
        const { person } = await personWithoutLogin(church, { name: "Maria", email: "maria@example.com" });
        const content: NotificationContent = {
            church: { name: church.name, slug: church.slug },
            assignments: [
                {
                    assignmentId: "00000000-0000-7000-8000-000000000001",
                    service: "Sabbath worship",
                    ministry: "Music",
                    position: null,
                    startsAt: "2028-11-04T12:00:00.000Z",
                    endsAt: "2028-11-04T13:30:00.000Z",
                    timeZone: "America/Sao_Paulo",
                    change: "added",
                    status: "confirmed",
                },
            ],
            swap: { requestId: "00000000-0000-7000-8000-000000000002", kind: "swap", ministry: "Music", voidReason: "positionChanged" },
            churchExport: { id: "00000000-0000-7000-8000-000000000003", expiresAt: "2028-11-04T12:00:00.000Z" },
        };
        const carrying = [];
        for (const kind of NOTIFICATION_KINDS) {
            sent.length = 0;
            const { deliveries } = await db.notification.create({
                data: {
                    churchId: church.id,
                    personId: person.id,
                    kind,
                    locale: "en",
                    content: {
                        ...content,
                        ...(kind === "reminder" && { days: 1 }),
                        ...(kind === "deadlineReminder" && { deadline: "2028-11-01" }),
                    },
                    deliveries: { create: { channel: "email", address: "maria@example.com" } },
                },
                select: { deliveries: { select: { id: true } } },
            });
            expect(await deliverNotification({ deliveryId: deliveries[0]!.id })).toBe("sent");
            if (versesIn(sent[0]!.text, "en").length) carrying.push(kind);
        }
        expect(carrying).toEqual(["reminder", "swapAccepted"]);
    });
});
