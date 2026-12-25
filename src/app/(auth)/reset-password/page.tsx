import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { withMessages } from "@/i18n/area-messages";
import { getSession } from "@/lib/auth";
import { AccessFrame } from "../access-frame";
import { linkMetadata } from "../link-page";
import { PasswordLinkUnavailable, ResetPasswordForm } from "./reset-password-form";

export async function generateMetadata(): Promise<Metadata> {
    return linkMetadata((await getTranslations("ResetPassword"))("metaTitle"));
}

type ResetPasswordPageProps = { searchParams: Promise<{ token?: string; invite?: string; error?: string }> };

/** Reached from the "forgot password" e-mail (via Better Auth's redirect) or from an invite e-mail, signed in on this browser or not. */
async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
    const [{ token, invite, error }, session, t] = await Promise.all([searchParams, getSession(), getTranslations("ResetPassword")]);
    const title = invite === "1" ? t("titleInvite") : t("title");
    return (
        <AccessFrame>
            {token && !error ? (
                <ResetPasswordForm
                    token={token}
                    title={title}
                    signedInAs={session?.user.email ?? null}
                    welcome={<WelcomePhrase subject="access" className="pt-0" />}
                />
            ) : (
                <PasswordLinkUnavailable title={title} />
            )}
        </AccessFrame>
    );
}

export default withMessages("(auth)/reset-password/page", ResetPasswordPage);
