import type { Prisma } from "@prisma/client";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { activeGuardianLink, resolveWhatsAppPreference } from "@/features/whatsapp/channel-preference";
import { notDeleted } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";

type Tx = Prisma.TransactionClient;

/**
 * Eligibility is specific to a Person and Link, even when two People share a number. Every Notification needs the
 * Consent the Church requires, except a Consent request: a `new` one may go to any active adult Link (the request is
 * being written), and an `open` one to a Link whose request still stands (pending, or a former minor's own request over
 * the Guardian's proof), as a queued send finds it.
 */
export async function whatsAppRecipients(
    tx: Tx,
    churchId: string,
    identities: readonly EffectiveIdentity[],
    { consentRequest }: { consentRequest?: "new" | "open" } = {},
) {
    const candidates = identities.filter(
        ({ phone, receiveWhatsApp }) =>
            phone && normalizePhone(phone) === phone && resolveWhatsAppPreference(receiveWhatsApp, phone, false),
    );
    if (!candidates.length) return new Map<string, string>();
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "evolution" },
        select: { requireConsent: true },
    });
    if (!church) return new Map<string, string>();
    const consent: Prisma.LinkWhereInput =
        consentRequest === "new"
            ? {}
            : consentRequest === "open"
              ? { consentState: { in: ["pending", "given"] }, consentNonce: { not: null }, consentExpiresAt: { gt: new Date() } }
              : { consentState: church.requireConsent ? "given" : { notIn: ["refused", "revoked"] } };
    const links = await tx.link.findMany({
        where: {
            churchId,
            active: true,
            ...consent,
            personId: { in: candidates.map(({ personId }) => personId) },
            person: { links: { none: activeGuardianLink } },
        },
        select: { personId: true },
    });
    const eligible = new Set(links.map(({ personId }) => personId));
    return new Map(candidates.filter(({ personId }) => eligible.has(personId)).map(({ personId, phone }) => [personId, phone!]));
}
