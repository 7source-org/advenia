import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { cache } from "react";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { getPrivacyPage } from "@/features/privacy/service";
import { ApiError } from "@/lib/api/errors";

type PublicPrivacyPageProps = { params: Promise<{ church: string }> };

/** The Church's public privacy page, once per request (metadata and page share it); a deleted Church is the 404 page. */
const privacyPage = cache(async (slug: string) => {
    try {
        return await getPrivacyPage({ slug }, await getLocale());
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
});

export async function generateMetadata({ params }: PublicPrivacyPageProps): Promise<Metadata> {
    const { church } = await privacyPage((await params).church);
    const t = await getTranslations("PrivacyNotice");
    return { title: t("publicMetaTitle", { name: church.name }) };
}

/** Public, no login: the Church's current Privacy notice in the reader's language and its Data protection contact. */
export default async function PublicPrivacyPage({ params }: PublicPrivacyPageProps) {
    const { church, notice } = await privacyPage((await params).church);
    const t = await getTranslations("PrivacyNotice");
    return (
        <Card>
            <CardHeader>
                <h1 className="type-title">{t("title")}</h1>
                <CardDescription>{notice ? church.name : t("notPublishedPublic", { name: church.name })}</CardDescription>
            </CardHeader>
            {notice && (
                <CardContent>
                    <PrivacyNoticeView
                        html={notice.html}
                        version={notice.version}
                        publishedAt={notice.publishedAt}
                        contact={notice.dataProtectionContact}
                    />
                </CardContent>
            )}
        </Card>
    );
}
