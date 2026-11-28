"use server";

import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { acceptInvitationSchema, type AcceptInvitationInput } from "@/features/persons/schemas";
import { acceptInvitation, declineInvitation } from "@/features/persons/service";
import { runAction } from "@/lib/action";
import { getSession, sessionActor } from "@/lib/auth";

/** Whoever holds the link: nobody's session, or the one signed in on this browser. */
async function linkHolder() {
    const session = await getSession();
    return session ? sessionActor(session.user, session.session.id) : null;
}

/** Accepts the Invitation: the new login is signed in (its session cookie set) and lands on the Church's slug. */
export async function acceptInvitationAction(token: string, input: AcceptInvitationInput) {
    return runAction(async () => {
        const data = acceptInvitationSchema(await getTranslations("Validation")).parse(input);
        const accepted = await acceptInvitation(await linkHolder(), token, data, await headers());
        return { slug: accepted.church.slug };
    });
}

export async function declineInvitationAction(token: string) {
    return runAction(async () => declineInvitation(await linkHolder(), token));
}
