import type { Prisma } from "@prisma/client";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { activeGuardianLink, resolveWhatsAppPreference } from "@/features/whatsapp/channel-preference";
import { notDeleted } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";

type Tx = Prisma.TransactionClient;

/** One number a Person's WhatsApp Notification goes to, and whose it is: the Person's own, or their Guardian's. */
export type WhatsAppDestination = { recipient: "person" | "guardian"; phone: string };

/** A number WhatsApp can be sent to: stored in E.164, as `normalizePhone` writes it. */
export const isWhatsAppNumber = (phone: string | null): phone is string => !!phone && normalizePhone(phone) === phone;

/**
 * The WhatsApp deliveries whose confirmed send decides what the Person was told: their own copy, and a Guardian's
 * copy only when no copy of that Notification went to the minor's number (the Guardian's was the sole destination);
 * otherwise a Guardian's copy follows the copy rule and counts for nothing.
 */
export const countingWhatsAppCopy: Prisma.NotificationDeliveryWhereInput = {
    OR: [
        { recipient: "person" },
        { recipient: "guardian", notification: { deliveries: { none: { channel: "whatsapp", recipient: "person" } } } },
    ],
};

/**
 * Where each Person's WhatsApp Notifications go now, in a Church using EvolutionAPI or Meta Cloud API (none: not
 * reachable). Through Meta, a number qualifies only with this Link's WhatsApp authorization for that same number. Eligibility
 * is specific to a Person and Link, even when two People share a number.
 *
 * An adult is reached on their own number when their preference allows. A minor (a Guardian on any active Link) is
 * reached only through the Guardian on this Link: on the numbers the Guardian chose (the minor's, honouring the minor's
 * own opt-out, and the Guardian's), one copy when both are the same number, which then counts as the minor's own.
 *
 * Every Notification needs the Consent the Church requires, except the Consent messages: a `new` request may go to any
 * active Link (the request is being written), an `open` one to a Link whose request still stands (pending, or a former
 * minor's own request over the Guardian's proof), as a queued send finds it, and a `confirmation` to a Link whose
 * Consent is given. For a minor they go to the Guardian's number, whatever the Guardian chose for the minor's
 * Notifications.
 */
export async function whatsAppRecipients(
    tx: Tx,
    churchId: string,
    identities: readonly EffectiveIdentity[],
    { consentMessage }: { consentMessage?: "new" | "open" | "confirmation" } = {},
): Promise<Map<string, WhatsAppDestination[]>> {
    if (!identities.length) return new Map();
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true, whatsappProvider: { in: ["evolution", "meta"] } },
        select: { requireConsent: true, whatsappProvider: true },
    });
    if (!church) return new Map();
    const consent: Prisma.LinkWhereInput =
        consentMessage === "new"
            ? {}
            : consentMessage === "open"
              ? { consentState: { in: ["pending", "given"] }, consentNonce: { not: null }, consentExpiresAt: { gt: new Date() } }
              : consentMessage === "confirmation" || church.requireConsent
                ? { consentState: "given" }
                : { consentState: { notIn: ["refused", "revoked"] } };
    const links = await tx.link.findMany({
        where: { churchId, active: true, ...consent, personId: { in: identities.map(({ personId }) => personId) } },
        select: {
            personId: true,
            guardianName: true,
            guardianPhone: true,
            whatsAppToMinor: true,
            whatsAppToGuardian: true,
            whatsAppAuthorizations: { select: { recipient: true, phone: true } },
            person: { select: { links: { where: activeGuardianLink, select: { id: true }, take: 1 } } },
        },
    });
    const linkOf = new Map(links.map((link) => [link.personId, link]));
    const destinations = new Map<string, WhatsAppDestination[]>();
    for (const identity of identities) {
        const link = linkOf.get(identity.personId);
        if (!link) continue;
        // Meta reaches a number only with this Link's authorization for it: another Link's or an earlier number's is not enough
        const authorized = (recipient: WhatsAppDestination["recipient"], phone: string | null) =>
            !!phone &&
            (church.whatsappProvider !== "meta" ||
                link.whatsAppAuthorizations.some(
                    (authorization) => authorization.recipient === recipient && authorization.phone === phone,
                ));
        const own = isWhatsAppNumber(identity.phone) ? identity.phone : null;
        let found: WhatsAppDestination[];
        if (!link.person.links.length) {
            found =
                own && resolveWhatsAppPreference(identity.receiveWhatsApp, own, false) && authorized("person", own)
                    ? [{ recipient: "person", phone: own }]
                    : [];
        } else if (!link.guardianName) {
            // A minor through another Church's Guardian: nobody here chooses for them
            found = [];
        } else {
            const guardian = isWhatsAppNumber(link.guardianPhone) ? link.guardianPhone : null;
            if (consentMessage) {
                found = guardian && authorized("guardian", guardian) ? [{ recipient: "guardian", phone: guardian }] : [];
            } else {
                const toMinor = link.whatsAppToMinor && own && identity.receiveWhatsApp !== false && authorized("person", own) ? own : null;
                const toGuardian = link.whatsAppToGuardian && authorized("guardian", guardian) ? guardian : null;
                found = [
                    ...(toMinor ? [{ recipient: "person" as const, phone: toMinor }] : []),
                    ...(toGuardian && toGuardian !== toMinor ? [{ recipient: "guardian" as const, phone: toGuardian }] : []),
                ];
            }
        }
        if (found.length) destinations.set(identity.personId, found);
    }
    return destinations;
}
