import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listNoticeVersionsQuery } from "@/features/privacy/schemas";
import { getNoticeDraft, getPrivacyPage, listNoticeVersions } from "@/features/privacy/service";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { RetentionMismatch } from "../retention-mismatch";
import { NoticeEditor } from "./notice-editor";
import { NoticeVersions } from "./notice-versions";

type PrivacyNoticePageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("PrivacyNotice");
    return { title: t("metaTitle") };
}

/**
 * The Church's Privacy notice: everyone linked reads the current version; its administrators edit the draft and
 * publish it; they and the Instance administrator see every version.
 */
async function PrivacyNoticePage({ params, searchParams }: PrivacyNoticePageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:view")) notFound();
    const { church } = context;
    const t = await getTranslations("PrivacyNotice");
    const canEdit = can(context, "church:administer");
    const versionsQuery = listNoticeVersionsQuery.catch(listNoticeVersionsQuery.parse({})).parse(await searchParams);
    const [{ notice }, draft, versions] = await Promise.all([
        getPrivacyPage({ id: church.id }, await getLocale()),
        canEdit ? getNoticeDraft(context) : null,
        can(context, "church:privacy-notice") ? listNoticeVersions(context, versionsQuery) : null,
    ]);

    return (
        <>
            <div className="flex flex-col gap-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex flex-col gap-1">
                        <h1 className="type-title">{t("title")}</h1>
                        <p className="text-muted-foreground max-w-2xl">{t("description", { name: church.name })}</p>
                    </div>
                    {notice && (
                        <Link href={`/${church.slug}/privacy`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                            {t("openPublicPage")}
                        </Link>
                    )}
                </div>
                {draft && <RetentionMismatch mismatch={draft.retentionMismatch} slug={church.slug} />}
                {draft && (
                    <NoticeEditor
                        churchId={church.id}
                        defaultLanguage={draft.defaultLanguage}
                        texts={draft.texts}
                        version={draft.updatedAt.toISOString()}
                        nextVersion={draft.nextVersion}
                        newerReadyTextAvailable={draft.newerReadyTextAvailable}
                        hasContact={church.dataProtectionContact !== null}
                        settingsHref={`/${church.slug}/settings`}
                    />
                )}
                <Card className="max-w-3xl">
                    <CardHeader>
                        <CardTitle>{t("currentTitle")}</CardTitle>
                        {!notice && <CardDescription>{t("notPublished")}</CardDescription>}
                    </CardHeader>
                    {notice && (
                        <CardContent>
                            <PrivacyNoticeView notice={notice} country={church.country} />
                        </CardContent>
                    )}
                </Card>
                {versions && versions.pagination.total > 0 && (
                    <NoticeVersions
                        data={versions.data.map(({ publishedAt, ...version }) => ({ ...version, publishedAt: publishedAt.toISOString() }))}
                        pagination={versions.pagination}
                        defaultLanguage={church.defaultLanguage}
                    />
                )}
            </div>
            {/* Only for who edits it: a person reading a Privacy notice sees none */}
            {canEdit && <WelcomePhrase subject="administration" />}
        </>
    );
}

export default withMessages("(app)/[church]/privacy-notice/page", PrivacyNoticePage);
