import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Knowledge } from "@/components/assistant/knowledge";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { knowledgeEditor, listCategories, listSources } from "@/features/assistant/service";
import { knowledgeCategoriesQuery, knowledgeSourcesQuery, sourceSummaryView } from "@/features/assistant/schemas";
import { listMinistries } from "@/features/ministries/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";

export async function generateMetadata() {
    return { title: (await getTranslations("Knowledge"))("pageTitle") };
}

/** The Church's knowledge for a Person categories are delegated to: only those categories' sources. */
export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const context = await currentChurch((await params).church);
    const editor = await knowledgeEditor(context).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 403) notFound();
        throw error;
    });
    const t = await getTranslations("Knowledge");
    const { page, sort, approval } = await searchParams;
    const parsed = knowledgeSourcesQuery.safeParse({ page, sort, approval, pageSize: 10 });
    const query = parsed.success ? parsed.data : knowledgeSourcesQuery.parse({ pageSize: 10 });
    const [categories, choices, sources, ministries] = await Promise.all([
        listCategories(context, knowledgeCategoriesQuery.parse({ pageSize: 10 })),
        listCategories(context, knowledgeCategoriesQuery.parse({ pageSize: 100 })),
        listSources(context, query),
        can(context, "church:ministries") ? listMinistries(context, { page: 1, pageSize: 100 }) : { data: [] },
    ]);
    const iso = <T extends { updatedAt: Date }>(row: T) => ({ ...row, updatedAt: row.updatedAt.toISOString() });
    return (
        <>
            <div className="space-y-4">
                <h1 className="type-title">{t("pageTitle")}</h1>
                <p>{t("delegatedIntro")}</p>
                <Knowledge
                    churchId={context.church.id}
                    administrator={editor.administrator}
                    modes={editor.modes}
                    categories={{ ...categories, data: categories.data.map(iso) }}
                    choices={choices.data.map(iso)}
                    sources={{
                        ...sources,
                        data: sourceSummaryView.array().parse(
                            sources.data.map((row) => ({
                                ...iso(row),
                                startsAt: row.startsAt?.toISOString() ?? null,
                                endsAt: row.endsAt?.toISOString() ?? null,
                                checkedAt: row.checkedAt?.toISOString() ?? null,
                                fetchedAt: row.fetchedAt?.toISOString() ?? null,
                            })),
                        ),
                    }}
                    sort={query.sort}
                    approval={query.approval === "pending" ? "pending" : undefined}
                    ministries={ministries.data.map((ministry) => ({ id: ministry.id, name: ministry.name }))}
                />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}
