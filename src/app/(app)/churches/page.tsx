import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { AddressSearch } from "@/components/address-search";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { currentChurchImports } from "@/features/church-transfer/church-import";
import { listChurchesQuery } from "@/features/churches/schemas";
import { listChurches } from "@/features/churches/service";
import { ministryCatalogIn } from "@/features/ministries/service";
import { type Locale, locales } from "@/i18n/config";
import { TIME_ZONE_COOKIE, isTimeZone } from "@/i18n/time-zone";
import { pageOrLast } from "@/lib/api/pagination";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { env } from "@/lib/env";
import type { MinistryCatalogOption } from "@/app/(app)/[church]/ministries/ministry-catalog-checklist";
import { withMessages } from "@/i18n/area-messages";
import { ChurchImports } from "./church-imports";
import { toChurchRow } from "./church-row";
import { ChurchesTable } from "./churches-table";
import { CreateChurchDialog } from "./create-church-dialog";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Churches");
    return { title: t("metaTitle") };
}

type ChurchesPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function ChurchesPage({ searchParams }: ChurchesPageProps) {
    const actor = await requireActor();
    // The Church list is the Instance administrator's: for anyone else the page doesn't exist
    if (!can(actor, "churches:manage")) notFound();

    const t = await getTranslations("Churches");
    const locale = await getLocale();
    // Same service as GET /api/v1/churches — invalid params fall back to page 1; an empty search is none
    const { search, ...address } = await searchParams;
    const query = listChurchesQuery.catch(listChurchesQuery.parse({})).parse({ ...address, search: search || undefined });
    const [churches, imports] = await Promise.all([pageOrLast((asked) => listChurches(actor, asked), query), currentChurchImports(actor)]);
    // No Church at all (not just none matching a search): the page invites the first one
    const isEmpty = churches.pagination.total === 0 && !query.search;

    const detected = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
    // In every language: the checklist follows the default language chosen for the new Church
    const ministryCatalog = Object.fromEntries(
        await Promise.all(locales.map(async (language) => [language, await ministryCatalogIn(language)] as const)),
    ) as Record<Locale, MinistryCatalogOption[]>;

    const dialog = (
        <CreateChurchDialog
            detectedTimeZone={isTimeZone(detected) ? detected : null}
            appUrl={env.NEXT_PUBLIC_APP_URL}
            ministryCatalog={ministryCatalog}
            importMaxSizeMb={env.CHURCH_IMPORT_MAX_FILE_SIZE_MB}
            label={isEmpty ? t("createFirst") : t("create")}
        />
    );

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="text-muted-foreground">{t("description")}</p>
                </div>
                {dialog}
            </div>
            <ChurchImports imports={imports} />
            {isEmpty ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
                    <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
                    <p className="text-muted-foreground">{t("emptyDescription")}</p>
                </div>
            ) : (
                <>
                    <AddressSearch label={t("search")} placeholder={t("searchPlaceholder")} submitLabel={t("searchSubmit")} />
                    <ChurchesTable
                        data={churches.data.map((church) => toChurchRow(church, locale))}
                        pagination={churches.pagination}
                        sort={query.sort}
                        filtered={Boolean(query.search)}
                    />
                </>
            )}
            <WelcomePhrase subject="people" />
        </>
    );
}

export default withMessages("(app)/churches/page", ChurchesPage);
