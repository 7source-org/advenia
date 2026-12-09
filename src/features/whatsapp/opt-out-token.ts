import { signedIds } from "@/lib/security/signed-id";

const optOut = signedIds("advenia:whatsapp-opt-out:v1");
const guardianOptOut = signedIds("advenia:whatsapp-guardian-opt-out:v1");

/** A Person-wide opt-out token, independent of any phone number, Church, or other scoped link. */
export const whatsAppOptOutToken = (personId: string) => optOut.tokenOf(personId);
export const personIdOfWhatsAppOptOut = (token: string) => optOut.idOf(token);

/** A Guardian's opt-out token: it removes the Guardian's number from the minor's destinations on one Link. */
export const guardianWhatsAppOptOutToken = (churchId: string, personId: string) => guardianOptOut.tokenOf(`${churchId}_${personId}`);
export function linkOfGuardianWhatsAppOptOut(token: string) {
    const [churchId, personId] = guardianOptOut.idOf(token)?.split("_") ?? [];
    return churchId && personId ? { churchId, personId } : null;
}
