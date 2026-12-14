import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { ResetPasswordForm } from "./reset-password-form";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("ResetPassword");
    return { title: t("metaTitle") };
}

type ResetPasswordPageProps = { searchParams: Promise<{ token?: string; invite?: string; error?: string }> };

/** Reached from the "forgot password" e-mail (via Better Auth's redirect) or from an invite e-mail. */
export default async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
    const { token, invite, error } = await searchParams;
    return (
        <ResetPasswordForm
            token={error ? null : (token ?? null)}
            invite={invite === "1"}
            welcome={<WelcomePhrase subject="access" className="pt-0" />}
        />
    );
}
