import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { enabledSocialProviders } from "@/lib/auth/social";
import { env } from "@/lib/env";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("SignIn");
    return { title: t("metaTitle") };
}

export default function SignInPage() {
    // Suspense is required by useSearchParams in the form (callbackUrl)
    return (
        <Suspense>
            <SignInForm signUpEnabled={env.AUTH_SIGN_UP_ENABLED} socialProviders={enabledSocialProviders} />
        </Suspense>
    );
}
