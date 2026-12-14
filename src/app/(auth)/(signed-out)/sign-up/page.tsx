import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { env } from "@/lib/env";
import { SignUpForm } from "./sign-up-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("SignUp");
    return { title: t("metaTitle") };
}

export default function SignUpPage() {
    // Invite-only installations (AUTH_SIGN_UP_ENABLED=false): the page doesn't exist
    if (!env.AUTH_SIGN_UP_ENABLED) notFound();
    return (
        <>
            <SignUpForm requireVerification={env.AUTH_REQUIRE_EMAIL_VERIFICATION} />
            <WelcomePhrase subject="access" className="pt-0" />
        </>
    );
}
