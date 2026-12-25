import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AddressSearch } from "@/components/address-search";
import { AddressPager } from "@/components/pager";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listMinistriesQuery } from "@/features/ministries/schemas";
import { getMinistryCatalog, listMinistries, suggestedMinistryColor } from "@/features/ministries/service";
import { withMessages } from "@/i18n/area-messages";
import { MAX_PAGE_SIZE, pageOrLast } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { AddFromCatalogDialog } from "./add-from-catalog-dialog";
import { CreateMinistryDialog } from "./create-ministry-dialog";
import { MinistryCard } from "./ministry-card";
import { MinistryCardActions } from "./ministry-card-actions";
import { toMinistryRow } from "./ministry-row";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Ministries");
    return { title: t("metaTitle") };
}

type MinistriesPageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** The Church's Ministries as cards, alphabetical: seen by everyone linked to it, created, edited and deleted by its administrators. */
async function MinistriesPage({ params, searchParams }: MinistriesPageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:ministries")) notFound();
    const canManage = can(context, "church:manage-ministries");

    const t = await getTranslations("Ministries");
    // Same filters as GET /api/v1/churches/{id}/ministries, a whole grid per page; invalid params fall back to page 1
    const pageQuery = listMinistriesQuery.extend({ pageSize: listMinistriesQuery.shape.pageSize.default(MAX_PAGE_SIZE) });
    const { search, ...address } = await searchParams;
    // An empty search is none: what the browser sends by itself before the page is interactive
    const query = pageQuery.catch(pageQuery.parse({})).parse({ ...address, search: search || undefined });
    const [ministries, suggestedColor, catalog] = await Promise.all([
        pageOrLast((asked) => listMinistries(context, asked), query),
        canManage ? suggestedMinistryColor(context) : null,
        canManage ? getMinistryCatalog(context) : [],
    ]);
    const { church } = context;
    // No Ministry at all (not just none matching a search): the page invites the first one
    const isEmpty = ministries.pagination.total === 0 && !query.search;

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">{t("description", { name: church.name })}</p>
                </div>
                {canManage && suggestedColor && (
                    <div className="flex flex-wrap gap-2">
                        <AddFromCatalogDialog
                            churchId={church.id}
                            available={catalog.filter(({ available }) => available).map(({ available: _, ...entry }) => entry)}
                        />
                        <CreateMinistryDialog
                            churchId={church.id}
                            suggestedColor={suggestedColor}
                            label={isEmpty ? t("createFirst") : t("new")}
                        />
                    </div>
                )}
            </div>
            {isEmpty ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
                    <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
                    <p className="text-muted-foreground">{canManage ? t("emptyDescriptionManage") : t("emptyDescription")}</p>
                </div>
            ) : (
                <>
                    <AddressSearch label={t("search")} placeholder={t("searchPlaceholder")} submitLabel={t("searchSubmit")} />
                    {ministries.data.length === 0 ? (
                        <p className="text-muted-foreground">{t("noResults")}</p>
                    ) : (
                        <ul aria-label={t("listLabel")} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                            {ministries.data.map((ministry) => (
                                <li key={ministry.id}>
                                    <MinistryCard
                                        ministry={ministry}
                                        href={`/${church.slug}/ministries/${ministry.id}`}
                                        actions={
                                            canManage && (
                                                <MinistryCardActions
                                                    churchId={church.id}
                                                    churchSlug={church.slug}
                                                    ministry={toMinistryRow(ministry)}
                                                />
                                            )
                                        }
                                    />
                                </li>
                            ))}
                        </ul>
                    )}
                    <AddressPager pagination={ministries.pagination} />
                </>
            )}
            <WelcomePhrase subject="ministries" />
        </>
    );
}

export default withMessages("(app)/[church]/ministries/page", MinistriesPage);
