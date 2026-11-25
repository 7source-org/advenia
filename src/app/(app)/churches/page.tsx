import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listChurchesQuery } from "@/features/churches/schemas";
import { listChurches } from "@/features/churches/service";
import { countryTimeZones, listCountries } from "@/i18n/countries";
import { TIME_ZONE_COOKIE, isTimeZone } from "@/i18n/time-zone";
import { requireActor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { env } from "@/lib/env";
import { ChurchesTable } from "./churches-table";
import { type CountryOption, CreateChurchDialog } from "./create-church-dialog";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Churches");
    return { title: t("metaTitle") };
}

type ChurchesPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ChurchesPage({ searchParams }: ChurchesPageProps) {
    const actor = await requireActor();
    // The Church list is the Instance administrator's: for anyone else the page doesn't exist
    if (!can(actor, "churches:manage")) notFound();

    const t = await getTranslations("Churches");
    const locale = await getLocale();
    // Same service as GET /api/v1/churches — invalid params fall back to page 1
    const query = listChurchesQuery.catch(listChurchesQuery.parse({})).parse(await searchParams);
    const churches = await listChurches(actor, query);
    // No Church at all (not just none matching a search): the page invites the first one
    const isEmpty = churches.pagination.total === 0 && !query.search;

    const regionNames = new Intl.DisplayNames([locale], { type: "region" });
    const collator = new Intl.Collator(locale);
    const countries: CountryOption[] = listCountries()
        .map((code) => ({ code, name: regionNames.of(code) ?? code, timeZones: [...countryTimeZones(code)] }))
        .sort((a, b) => collator.compare(a.name, b.name));
    const countryNames = Object.fromEntries(countries.map(({ code, name }) => [code, name]));
    const detected = (await cookies()).get(TIME_ZONE_COOKIE)?.value;

    const dialog = (
        <CreateChurchDialog
            countries={countries}
            detectedTimeZone={isTimeZone(detected) ? detected : null}
            appUrl={env.NEXT_PUBLIC_APP_URL}
            label={isEmpty ? t("createFirst") : t("create")}
        />
    );

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
                    <p className="text-muted-foreground">{t("description")}</p>
                </div>
                {dialog}
            </div>
            {isEmpty ? (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
                    <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
                    <p className="text-muted-foreground">{t("emptyDescription")}</p>
                </div>
            ) : (
                <>
                    <form role="search" className="flex max-w-md gap-2">
                        <Input
                            name="search"
                            type="search"
                            defaultValue={query.search}
                            placeholder={t("searchPlaceholder")}
                            aria-label={t("search")}
                        />
                        <Button type="submit" variant="outline">
                            {t("searchSubmit")}
                        </Button>
                    </form>
                    <ChurchesTable
                        data={churches.data}
                        pagination={churches.pagination}
                        sort={query.sort}
                        countryNames={countryNames}
                        emptyMessage={t("noResults")}
                    />
                </>
            )}
        </>
    );
}
