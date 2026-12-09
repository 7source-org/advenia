import { signedIds } from "@/lib/security/signed-id";

const optOut = signedIds("advenia:whatsapp-opt-out:v1");

/** A Person-wide opt-out token, independent of any phone number, Church, or other scoped link. */
export const whatsAppOptOutToken = (personId: string) => optOut.tokenOf(personId);
export const personIdOfWhatsAppOptOut = (token: string) => optOut.idOf(token);
