import type { Metadata } from "next";
import { getTranslations, getLocale } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { getInvitationByToken } from "@/features/persons/service";
import { ApiError } from "@/lib/api/errors";
import { getSession } from "@/lib/auth";
import { InvitationCard, InvitationGone } from "./invitation-card";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Invitation");
    return { title: t("metaTitle") };
}

type InvitationPageProps = { params: Promise<{ token: string }> };

/**
 * Reached from a Church's invitation e-mail: public, the link's token is the proof. When the e-mail has a login, who is
 * signed in on this browser decides what it offers: sign in, sign out of another account, or accept.
 */
export default async function InvitationPage({ params }: InvitationPageProps) {
    const { token } = await params;
    let invitation;
    try {
        invitation = await getInvitationByToken(token, await getLocale());
    } catch (error) {
        if (error instanceof ApiError && error.code === "INVITATION_EXPIRED") return <InvitationGone reason="expired" />;
        if (error instanceof ApiError && error.status === 404) return <InvitationGone reason="invalid" />;
        throw error;
    }
    const session = await getSession();
    const signedInAs = session?.user.email ?? null;
    // E-mails are stored lower-cased; the service decides again by the login itself
    return (
        <>
            <DatesInReaderTimeZone />
            <InvitationCard
                token={token}
                invitation={invitation}
                signedInAs={signedInAs}
                signedInAsInvitee={signedInAs === invitation.email}
            />
        </>
    );
}
