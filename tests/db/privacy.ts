// Shared set-up of the privacy service tests: a Church's published Privacy notice, a Person who consented through the
// e-mailed request (and so holds a private manage token), and the retention job run until it removes a Link.
import { vi } from "vitest";
import { type ChurchContext, updateChurch } from "@/features/churches/service";
import type { RegisterPersonInput } from "@/features/persons/schemas";
import { registerPerson } from "@/features/persons/service";
import { confirmRetentionWarning, getPrivacyNotice, giveConsent, publishNotice, runRetention } from "@/features/privacy/service";
import { db } from "@/lib/db";
import { queuedEmails } from "./emails";

/** Publishes the Church's Privacy notice, setting the data protection contact publishing requires. */
export async function publishedNotice(context: ChurchContext) {
    await updateChurch(context.actor, context.church.id, {
        dataProtectionContact: { name: "Privacy desk", email: "privacy@example.com" },
    });
    return publishNotice(context, {});
}

/**
 * Registers a Person and gives Consent through the request e-mailed to them (to their Guardian, who confirms, when the
 * input names one): the Person and their private manage token. The Church's notice must be published.
 */
export async function managedPerson(context: ChurchContext, input: RegisterPersonInput) {
    const person = await registerPerson(context, input);
    const request = (await queuedEmails()).findLast((job) => job.template === "consent-request");
    if (!request) throw new Error("No consent request was queued: publish the Church's notice first");
    const { version } = await getPrivacyNotice(context.church.id);
    const { manageToken } = await giveConsent(null, request.props.url.split("/").at(-1)!, {
        language: "en",
        version,
        guardianConfirmed: Boolean(input.guardian),
    });
    if (!manageToken) throw new Error("A Person without a login must receive a manage token");
    return { person, manageToken };
}

/** Confirms every queued retention warning as sent, as the delivery receipt does. */
export async function confirmRetentionWarnings() {
    for (const job of await queuedEmails()) {
        if (job.template === "retention-warning") await confirmRetentionWarning(job.props.warning);
    }
}

/**
 * Deactivates the Link long past the retention period and runs retention to its end: the warning, then its thirty
 * days. Leaves the clock faked 31 days ahead: restore it with `vi.useRealTimers()`.
 */
export async function retainUntilRemoved(linkId: string) {
    const deactivatedAt = new Date(Date.now() - 4 * 365 * 24 * 60 * 60 * 1000);
    await db.link.update({ where: { id: linkId }, data: { active: false, deactivatedAt, deactivationCause: "administrator" } });
    await runRetention();
    await confirmRetentionWarnings();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));
    await runRetention();
}
