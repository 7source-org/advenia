import type { Prisma } from "@prisma/client";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { activeGuardianLink, resolveWhatsAppPreference } from "@/features/whatsapp/channel-preference";
import { notDeleted } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";

type Tx = Prisma.TransactionClient;

/** One number a Person's WhatsApp Notification goes to, and whose it is: the Person's own, or their Guardian's. */
export type WhatsAppDestination = { recipient: "person" | "guardian"; phone: string };

const valid = (phone: string | null): phone is string => !!phone && normalizePhone(phone) === phone;

/**
 * Where each Person's WhatsApp Notifications go now, in a Church using EvolutionAPI (none: not reachable). Eligibility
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
        where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "evolution" },
        select: { requireConsent: true },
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
            person: { select: { links: { where: activeGuardianLink, select: { id: true }, take: 1 } } },
        },
    });
    const linkOf = new Map(links.map((link) => [link.personId, link]));
    const destinations = new Map<string, WhatsAppDestination[]>();
    for (const identity of identities) {
        const link = linkOf.get(identity.personId);
        if (!link) continue;
        const own = valid(identity.phone) ? identity.phone : null;
        let found: WhatsAppDestination[];
        if (!link.person.links.length) {
            found = own && resolveWhatsAppPreference(identity.receiveWhatsApp, own, false) ? [{ recipient: "person", phone: own }] : [];
        } else if (!link.guardianName) {
            // A minor through another Church's Guardian: nobody here chooses for them
            found = [];
        } else {
            const guardian = valid(link.guardianPhone) ? link.guardianPhone : null;
            if (consentMessage) {
                found = guardian ? [{ recipient: "guardian", phone: guardian }] : [];
            } else {
                const toMinor = link.whatsAppToMinor && own && identity.receiveWhatsApp !== false ? own : null;
                const toGuardian = link.whatsAppToGuardian ? guardian : null;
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
