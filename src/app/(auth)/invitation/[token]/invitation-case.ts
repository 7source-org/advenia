import type { InvitationDetails } from "@/features/persons/schemas";

/** The four ways an Invitation is accepted; each has its own component, and the page shows one. */
export type InvitationCase = "acceptWithPassword" | "acceptAsInvitee" | "switchAccount" | "signInFirst";

/**
 * Which one the reader needs: with no login for the Invitation's e-mail, a new password; with one, that login's session.
 * Only what is offered: the service decides again who accepts.
 */
export function invitationCase(
    { hasLogin, email }: Pick<InvitationDetails, "hasLogin" | "email">,
    /** The e-mail of the login signed in on this browser, if any. E-mails are stored lower-cased. */
    signedInAs: string | null,
): InvitationCase {
    if (!hasLogin) return "acceptWithPassword";
    if (!signedInAs) return "signInFirst";
    return signedInAs === email ? "acceptAsInvitee" : "switchAccount";
}
