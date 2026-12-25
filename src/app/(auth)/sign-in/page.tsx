import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getInstance } from "@/features/instance/service";
import { withMessages } from "@/i18n/area-messages";
import { getSession } from "@/lib/auth";
import { safeCallbackUrl } from "@/lib/auth/redirect";
import { AccessFrame } from "../access-frame";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("SignIn");
    return { title: t("metaTitle") };
}

type SignInPageProps = { searchParams: Promise<{ callbackUrl?: string | string[] }> };

async function SignInPage({ searchParams }: SignInPageProps) {
    const [session, { callbackUrl }] = await Promise.all([getSession(), searchParams]);
    // Already signed in: straight to where the link was going, when that is a page of this app
    if (session) redirect(safeCallbackUrl(callbackUrl));

    const { signIn } = getInstance();
    // Suspense is required by useSearchParams in the form (callbackUrl)
    return (
        <AccessFrame>
            <Suspense>
                <SignInForm signUpEnabled={signIn.signUp} socialProviders={signIn.socialProviders} />
            </Suspense>
            <WelcomePhrase subject="access" className="pt-0" />
        </AccessFrame>
    );
}

export default withMessages("(auth)/sign-in/page", SignInPage);
