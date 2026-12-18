import { createFormatter, createTranslator } from "next-intl";
import { messagesFor } from "@/i18n/messages";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { resolveChurchContext } from "@/features/churches/service";
import { notificationContentSchema, type NotifiedAssignment } from "@/features/notifications/schemas";
import { respondToAssignment } from "@/features/schedules/service";
import { effectiveMode } from "./operations";
import { normalize } from "./screening";
import type { Destination } from "./whatsapp-delivery";

// A WhatsApp reply quoting a verified Notification: the quote tells which Church and which Assignments it is about,
// never who may act. An explicit confirmation answers the single pending one under the Person's current authority and
// the Church's current policy; anything else is left to the conversation.

const confirmations = new Set([
    "confirm",
    "confirmed",
    "i confirm",
    "yes i confirm",
    "confirmo",
    "eu confirmo",
    "yo confirmo",
    "sim confirmo",
    "si confirmo",
    "confirmado",
    "confirmada",
]);
/** Whether a reply is an explicit confirmation ("I confirm", "confirmo"), never a bare "yes". */
export const confirmsExplicitly = (text: string) =>
    confirmations.has(
        normalize(text)
            .replace(/[^\p{L}\s]/gu, " ")
            .trim()
            .replace(/\s+/g, " "),
    );

/**
 * The answer to an explicit confirmation quoting the Notification, read only now that the sender's identity, Link and
 * acceptance were checked. Changes at most the single pending Assignment it covers, as it stands now.
 */
export async function confirmQuoted({ actor, setting }: Destination, notificationId: string, url: string, now = new Date()) {
    const { access, locale, timeZone, identity } = setting;
    const messages = await messagesFor(locale);
    const t = createTranslator({ locale, messages, namespace: "AssistantWhatsApp.quote" });
    const format = createFormatter({ locale, timeZone });
    const notification = await db.notification.findFirst({
        where: { id: notificationId, churchId: access.churchId },
        select: { content: true, createdAt: true },
    });
    const content = notificationContentSchema.safeParse(notification?.content);
    if (!notification || !content.success) return t("gone", { url });
    const notifiedById = new Map(content.data.assignments.map((a) => [a.assignmentId, a]));
    const rows = await db.assignment.findMany({
        where: { id: { in: [...notifiedById.keys()] }, linkId: access.id, ...notDeleted, schedule: { ...notDeleted, status: "published" } },
        select: {
            id: true,
            status: true,
            schedule: { select: { serviceId: true, ministryId: true, publishedAt: true, service: { select: { startsAt: true } } } },
        },
        orderBy: { id: "asc" },
    });
    const label = (entry: NotifiedAssignment) =>
        [
            entry.service,
            [entry.ministry, entry.position].filter(Boolean).join(" · "),
            entry.startsAt &&
                format.dateTime(new Date(entry.startsAt), { dateStyle: "medium", timeStyle: "short", timeZone: entry.timeZone }),
        ]
            .filter(Boolean)
            .join(" — ");
    const pending = rows.filter((row) => row.status === "pending");
    if (pending.length > 1)
        return [t("which"), ...pending.map((row, i) => `${i + 1}. ${label(notifiedById.get(row.id)!)}`), url].join("\n");
    const [row] = pending;
    if (!row) {
        const [answered] = rows;
        if (!answered) return t("gone", { url });
        const status = answered.status === "confirmed" ? "confirmedAlready" : answered.status === "declined" ? "declined" : "answered";
        return t(status, { assignment: label(notifiedById.get(answered.id)!) });
    }
    const assignment = label(notifiedById.get(row.id)!);
    const { schedule } = row;
    if (schedule.service.startsAt && schedule.service.startsAt <= now) return t("started", { assignment });
    // A republication after the message asks again: the Person confirms what is published now, never what they were told.
    const link = await db.responseLink.findFirst({
        where: { notificationId, assignmentId: row.id, recipient: "person" },
        select: { publishedAt: true },
    });
    const notifiedPublishedAt = link?.publishedAt ?? notification.createdAt;
    if (!schedule.publishedAt || schedule.publishedAt > notifiedPublishedAt) return t("changed", { url });
    if (effectiveMode(identity.policies, "respond_to_assignment") !== "auto") return t("proof", { url });
    const church = await resolveChurchContext(actor, { id: access.churchId });
    if (!can(church, "church:schedules") || church.link?.id !== access.id) return t("proof", { url });
    try {
        await respondToAssignment(church, { serviceId: schedule.serviceId, ministryId: schedule.ministryId }, row.id, {
            response: "confirm",
            publishedAt: schedule.publishedAt.toISOString(),
        });
    } catch (error) {
        // A deadline passed or a change since the checks above: the Person reads why, and nothing was confirmed.
        if (!(error instanceof ApiError)) throw error;
        const errors = createTranslator({ locale, messages, namespace: "Errors.codes" });
        const code = error.code as Parameters<typeof errors>[0];
        return errors.has(code) ? `${errors(code)} ${url}` : t("proof", { url });
    }
    return t("confirmed", { assignment });
}
