import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { withMessages } from "@/i18n/area-messages";
import { AccessFrame } from "../access-frame";
import { ForgotPasswordForm } from "./forgot-password-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ForgotPassword");
    return { title: t("metaTitle") };
}

function ForgotPasswordPage() {
    return (
        <AccessFrame>
            <ForgotPasswordForm />
            <WelcomePhrase subject="access" className="pt-0" />
        </AccessFrame>
    );
}

export default withMessages("(auth)/forgot-password/page", ForgotPasswordPage);
