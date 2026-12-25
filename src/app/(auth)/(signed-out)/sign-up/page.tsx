import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { withMessages } from "@/i18n/area-messages";
import { env } from "@/lib/env";
import { AccessFrame } from "../../access-frame";
import { SignUpForm } from "./sign-up-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("SignUp");
    return { title: t("metaTitle") };
}

function SignUpPage() {
    // Invite-only installations (AUTH_SIGN_UP_ENABLED=false): the page doesn't exist
    if (!env.AUTH_SIGN_UP_ENABLED) notFound();
    return (
        <AccessFrame>
            <SignUpForm requireVerification={env.AUTH_REQUIRE_EMAIL_VERIFICATION} />
            <WelcomePhrase subject="access" className="pt-0" />
        </AccessFrame>
    );
}

export default withMessages("(auth)/(signed-out)/sign-up/page", SignUpPage);
