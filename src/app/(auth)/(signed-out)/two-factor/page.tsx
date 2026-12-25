import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { withMessages } from "@/i18n/area-messages";
import { AccessFrame } from "../../access-frame";
import { TwoFactorForm } from "./two-factor-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("TwoFactor");
    return { title: t("metaTitle") };
}

/** Second step of the sign-in of users with two-factor authentication (Better Auth keeps the first step in a cookie). */
function TwoFactorPage() {
    return (
        <AccessFrame>
            <Suspense>
                <TwoFactorForm />
            </Suspense>
            <WelcomePhrase subject="access" className="pt-0" />
        </AccessFrame>
    );
}

export default withMessages("(auth)/(signed-out)/two-factor/page", TwoFactorPage);
