import type { Prisma } from "@prisma/client";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { activeGuardianLink, resolveWhatsAppPreference } from "@/features/whatsapp/channel-preference";
import { notDeleted } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";

type Tx = Prisma.TransactionClient;

/** Eligibility is specific to a Person and Link, even when two People share a number. */
export async function whatsAppRecipients(tx: Tx, churchId: string, identities: readonly EffectiveIdentity[]) {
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
    const links = await tx.link.findMany({
        where: {
            churchId,
            active: true,
            consentState: church.requireConsent ? "given" : { notIn: ["refused", "revoked"] },
            personId: { in: candidates.map(({ personId }) => personId) },
            person: { links: { none: activeGuardianLink } },
        },
        select: { personId: true },
    });
    const eligible = new Set(links.map(({ personId }) => personId));
    return new Map(candidates.filter(({ personId }) => eligible.has(personId)).map(({ personId, phone }) => [personId, phone!]));
}
