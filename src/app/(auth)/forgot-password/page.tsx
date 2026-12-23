import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { ForgotPasswordForm } from "./forgot-password-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ForgotPassword");
    return { title: t("metaTitle") };
}

export default function ForgotPasswordPage() {
    return (
        <>
            <ForgotPasswordForm />
            <WelcomePhrase subject="access" className="pt-0" />
        </>
    );
}
