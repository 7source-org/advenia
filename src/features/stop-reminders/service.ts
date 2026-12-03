// "Stop reminders" (GLOSSARY.md): every reminder carries a link that turns the Person's reminders off without a login.
// The signed token is the proof; opening the link changes nothing, only confirming does. Essential Notifications
// cannot be turned off.
import { personIdOfStopToken } from "@/features/notifications/stop-token";
import { notificationLocale } from "@/features/notifications/service";
import { effectiveIdentity } from "@/features/persons/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import type { StopReminders } from "./schemas";

const linkNotFound = () => ApiError.notFound("This link to stop reminders is not valid", "STOP_REMINDERS_LINK_NOT_FOUND");

function refuseApiKey(actor: Actor | null) {
    if (actor?.via === "apiKey")
        throw ApiError.forbidden("Stopping reminders is the person's own choice, never an API key's", "SESSION_REQUIRED");
}

/** The Person a token proves, as the page shows them (in their language, else their Church's). */
async function viewOf(token: string): Promise<StopReminders & { personId: string }> {
    const personId = personIdOfStopToken(token);
    const identity = personId ? await effectiveIdentity(personId) : null;
    if (!personId || !identity) throw linkNotFound();
    const link = await db.link.findFirst({
        where: { personId, church: notDeleted },
        orderBy: { createdAt: "asc" },
        select: { church: { select: { defaultLanguage: true } } },
    });
    return {
        personId,
        language: notificationLocale(identity.language, link?.church.defaultLanguage ?? ""),
        person: { name: identity.name },
        receiveReminders: identity.receiveReminders,
    };
}

/** Public, the signed token is the proof: whose reminders the link stops and whether they are on. Changes nothing. */
export async function getStopReminders(actor: Actor | null, token: string): Promise<StopReminders> {
    refuseApiKey(actor);
    const { personId: _personId, ...view } = await viewOf(token);
    return view;
}

/** Public, the signed token is the proof: turns the Person's reminders off (already off: unchanged). */
export async function confirmStopReminders(actor: Actor | null, token: string): Promise<StopReminders> {
    refuseApiKey(actor);
    const { personId, ...view } = await viewOf(token);
    if (view.receiveReminders) {
        await db.$transaction(async (tx) => {
            await tx.person.update({ where: { id: personId }, data: { receiveReminders: false }, select: { id: true } });
            await audit(
                {
                    action: "person.reminders-off",
                    userId: null,
                    entity: "person",
                    entityId: personId,
                    metadata: { via: "stopRemindersLink" },
                },
                tx,
            );
        });
    }
    return { ...view, receiveReminders: false };
}
