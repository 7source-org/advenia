// What a Meta template button opens without a login: the signed suffix is the proof. Opening changes nothing; the
// Assignments are answered through their Response links, under the Response link rules as they stand then.
import { effectiveIdentity } from "@/features/persons/service";
import { responseLinkToken } from "@/features/response-links/token";
import { guardianWhatsAppOptOutToken, whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";
import { isLocale } from "@/i18n/config";
import { ApiError } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { isPrivacyKind, notificationContentSchema, notificationKindSchema, type WhatsAppAction } from "./schemas";
import { welcomeSubjectOf } from "./welcome-subject";
import { whatsAppActionTargetOf } from "./whatsapp-action-token";

const notFound = () => ApiError.notFound("This WhatsApp link is not valid", "WHATSAPP_ACTION_NOT_FOUND");

/** Public, the signed suffix is the proof: what the button opens, as it stands now. Changes nothing. */
export async function getWhatsAppAction(actor: Actor | null, token: string): Promise<WhatsAppAction> {
    if (actor?.via === "apiKey") throw ApiError.forbidden("A WhatsApp link is the recipient's own, never an API key's", "SESSION_REQUIRED");
    const target = whatsAppActionTargetOf(token);
    if (!target) {
        // Guessing tokens costs the guesser, never the recipients
        await consumeRateLimit("whatsapp-action-invalid", { points: 30, duration: 60 });
        throw notFound();
    }
    if (target.type === "consent") return { type: "consent", consentToken: target.token };
    if (target.type === "church") return { type: "church", churchId: target.churchId };
    const delivery = await db.notificationDelivery.findFirst({
        where: { id: target.deliveryId, channel: "whatsapp", notification: { church: { ...notDeleted, active: true } } },
        select: {
            recipient: true,
            notification: {
                select: { id: true, churchId: true, personId: true, kind: true, locale: true, content: true, createdAt: true },
            },
        },
    });
    const notification = delivery?.notification;
    const kind = notification && notificationKindSchema.parse(notification.kind);
    // Removal erases the recipient from the Notification: the link then opens nothing
    if (!delivery || !notification?.personId || !kind || isPrivacyKind(kind)) throw notFound();
    const { personId, churchId } = notification;
    const [identity, link, responseLinks] = await Promise.all([
        effectiveIdentity(personId),
        db.link.findUnique({ where: { personId_churchId: { personId, churchId } }, select: { guardianName: true, guardianPhone: true } }),
        db.responseLink.findMany({
            where: { notificationId: notification.id, recipient: delivery.recipient },
            select: { id: true, assignmentId: true },
        }),
    ]);
    if (!identity || !link) throw notFound();
    const content = notificationContentSchema.parse(notification.content);
    const tokenOf = new Map(responseLinks.map(({ id, assignmentId }) => [assignmentId, responseLinkToken(id)]));
    const guardian = delivery.recipient === "guardian";
    return {
        type: "details",
        language: isLocale(notification.locale) ? notification.locale : env.APP_DEFAULT_LOCALE,
        kind,
        church: { name: content.church.name },
        person: { name: identity.name },
        guardian,
        assignments: content.assignments.map((item) => ({ ...item, responseToken: tokenOf.get(item.assignmentId) ?? null })),
        notes: content.notes ?? [],
        days: content.days ?? null,
        deadline: content.deadline ?? null,
        optOutToken: guardian ? guardianWhatsAppOptOutToken(churchId, personId, link) : whatsAppOptOutToken(personId),
        welcomeSubject: welcomeSubjectOf(kind, content),
        createdAt: notification.createdAt,
    };
}
