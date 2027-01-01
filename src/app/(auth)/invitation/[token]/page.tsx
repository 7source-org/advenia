import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { NoticeChanges } from "@/components/privacy/notice-changes";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { buttonVariants } from "@/components/ui/button";
import type { InvitationDetails } from "@/features/persons/schemas";
import { getInvitationByToken } from "@/features/persons/service";
import { withMessages } from "@/i18n/area-messages";
import { getSession } from "@/lib/auth";
import { withCallbackUrl } from "@/lib/auth/redirect";
import { LinkUnavailable } from "../../access-card";
import { AccessFrame } from "../../access-frame";
import { linkMetadata, readLink } from "../../link-page";
import { AcceptAsInvitee } from "./accept-as-invitee";
import { AcceptWithPassword } from "./accept-with-password";
import { invitationCase } from "./invitation-case";
import { InvitationFrame } from "./invitation-frame";
import { SwitchAccount } from "./switch-account";

export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("Invitation"))("metaTitle"));
}

/**
 * Reached from a Church's invitation e-mail: public, the link's token is the proof. Whether the e-mail has a login and who is
 * signed in on this browser decide here which one way to accept it shows.
 */
async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const [t, format, session, { data: invitation, refused }] = await Promise.all([
        getTranslations("Invitation"),
        getFormatter(),
        getSession(),
        getLocale().then((language) => readLink(() => getInvitationByToken(token, language))),
    ]);
    if (!invitation) {
        return (
            <AccessFrame>
                <LinkUnavailable title={t(`${refused}Title`)} description={t(`${refused}Description`)} />
            </AccessFrame>
        );
    }
    const { churchName: church, inviterName: inviter } = invitation;
    const invitedBy = inviter ? t("invitedBy", { inviter, church }) : t("invitedByChurch", { church });
    const expires = t("expires", { date: format.dateTime(invitation.expiresAt, "tableTime") });
    return (
        <AccessFrame>
            <DatesInReaderTimeZone />
            <InvitationFrame token={token} church={church} description={`${invitedBy} ${expires}`}>
                <Invited invitation={invitation} />
                <WayToAccept token={token} invitation={invitation} signedInAs={session?.user.email ?? null} />
            </InvitationFrame>
        </AccessFrame>
    );
}

/** Who is invited, and the Church's Privacy notice. */
async function Invited({ invitation: { name, email, notice, minor } }: { invitation: InvitationDetails }) {
    const t = await getTranslations("Invitation");
    return (
        <>
            <dl className="grid gap-1 text-base wrap-anywhere">
                <dt className="text-muted-foreground">{t("name")}</dt>
                <dd className="font-medium">{name}</dd>
                <dt className="text-muted-foreground">{t("email")}</dt>
                <dd className="font-medium">{email}</dd>
            </dl>
            {notice && <PrivacyNoticeView notice={notice} collapseLabel={t("readNotice")} />}
            {notice && !minor && <p className="text-sm text-muted-foreground">{t("acceptanceConsent")}</p>}
        </>
    );
}

type WayToAcceptProps = { token: string; invitation: InvitationDetails; signedInAs: string | null };

async function WayToAccept({ token, invitation, signedInAs }: WayToAcceptProps) {
    const { churchName: church, email, notice, minor } = invitation;
    const consent = notice && !minor ? { version: notice.version, language: notice.language } : undefined;
    const whatChanged = notice && <NoticeChanges notice={notice} />;
    switch (invitationCase(invitation, signedInAs)) {
        case "acceptWithPassword":
            return <AcceptWithPassword token={token} church={church} consent={consent} whatChanged={whatChanged} email={email} />;
        case "acceptAsInvitee":
            return <AcceptAsInvitee token={token} church={church} consent={consent} whatChanged={whatChanged} email={email} />;
        case "switchAccount":
            return <SwitchAccount email={email} signedInAs={signedInAs!} />;
        case "signInFirst": {
            const t = await getTranslations("Invitation");
            const here = `/invitation/${encodeURIComponent(token)}`;
            return (
                <>
                    <p className="text-sm break-words text-muted-foreground">{t("hasLogin", { email })}</p>
                    {/* Loads a document (not `Link`): a language chosen on this page is not that of the next one, `<html>` included */}
                    <a href={withCallbackUrl("/sign-in", here)} className={buttonVariants()}>
                        {t("signIn")}
                    </a>
                </>
            );
        }
    }
}

export default withMessages("(auth)/invitation/[token]/page", InvitationPage);
