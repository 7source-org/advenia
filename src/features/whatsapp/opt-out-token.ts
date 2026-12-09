import { createHash } from "node:crypto";
import { signedIds } from "@/lib/security/signed-id";

const optOut = signedIds("advenia:whatsapp-opt-out:v1");
const guardianOptOut = signedIds("advenia:whatsapp-guardian-opt-out:v2");

/** A Person-wide opt-out token, independent of any phone number, Church, or other scoped link. */
export const whatsAppOptOutToken = (personId: string) => optOut.tokenOf(personId);
export const personIdOfWhatsAppOptOut = (token: string) => optOut.idOf(token);

/** The Guardian a token was made for: a change of Guardian or of their number ends its authority. */
export type GuardianOfLink = { guardianName: string | null; guardianPhone: string | null };
const guardianKey = ({ guardianName, guardianPhone }: GuardianOfLink) =>
    createHash("sha256")
        .update(JSON.stringify([guardianName, guardianPhone]))
        .digest("hex")
        .slice(0, 32);

/** A Guardian's opt-out token: it removes the Guardian's number from the minor's destinations on one Link. */
export const guardianWhatsAppOptOutToken = (churchId: string, personId: string, guardian: GuardianOfLink) =>
    guardianOptOut.tokenOf(`${churchId}_${personId}_${guardianKey(guardian)}`);
export function linkOfGuardianWhatsAppOptOut(token: string) {
    const [churchId, personId, key] = guardianOptOut.idOf(token)?.split("_") ?? [];
    return churchId && personId && key
        ? { churchId, personId, isCurrent: (guardian: GuardianOfLink) => guardian.guardianName !== null && guardianKey(guardian) === key }
        : null;
}
