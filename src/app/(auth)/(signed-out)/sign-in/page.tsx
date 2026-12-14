import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { getInstance } from "@/features/instance/service";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("SignIn");
    return { title: t("metaTitle") };
}

export default function SignInPage() {
    const { signIn } = getInstance();
    // Suspense is required by useSearchParams in the form (callbackUrl)
    return (
        <>
            <Suspense>
                <SignInForm signUpEnabled={signIn.signUp} socialProviders={signIn.socialProviders} />
            </Suspense>
            <WelcomePhrase subject="access" className="pt-0" />
        </>
    );
}
