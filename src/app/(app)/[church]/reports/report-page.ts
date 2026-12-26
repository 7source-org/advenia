import { Temporal } from "@js-temporal/polyfill";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ChurchContext } from "@/features/churches/service";
import { reportPresets } from "@/features/reports/periods";
import type { ReportKind } from "@/features/reports/schemas";
import { reportMinistries } from "@/features/reports/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";

export type SearchParams = Record<string, string | string[] | undefined>;

/**
 * What every Report screen starts from: checks `church:reports`, computes the period presets from today in the Church's
 * time zone, starts reading the caller's Ministries, and merges default dates into the address's filters. Returning
 * `ministries` as a promise lets each page start its Report query in parallel.
 */
export function reportSetup(context: ChurchContext, searchParams: SearchParams) {
    if (!can(context, "church:reports")) notFound();
    const presets = reportPresets(Temporal.Now.plainDateISO(context.church.timeZone).toString());
    const [thisMonth] = presets;
    const params = { ...searchParams, from: searchParams.from ?? thisMonth!.from, to: searchParams.to ?? thisMonth!.to };
    return {
        presets,
        ministries: reportMinistries(context),
        params,
        defaults: { from: thisMonth!.from, to: thisMonth!.to },
    };
}

/**
 * The `/api/v1` address of the Report on screen, for its files: the query as the page read it, the default period
 * included, so a file always covers what is shown.
 */
export function reportPath(context: ChurchContext, kind: ReportKind, query: Record<string, string | boolean | string[]>) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) for (const each of [value].flat()) search.append(key, String(each));
    return `/api/v1/churches/${context.church.id}/reports/${kind}?${search}`;
}

/**
 * Generates a Report for the screen. A refusal the person can act on (the period, a Ministry, too many Reports in a
 * minute) becomes its translated message; anything else is an error page.
 */
export async function generateForScreen<T>(
    generate: () => Promise<T>,
): Promise<{ report: T; error: null } | { report: null; error: string }> {
    try {
        return { report: await generate(), error: null };
    } catch (error) {
        if (!(error instanceof ApiError) || ![400, 404, 429].includes(error.status)) throw error;
        if (error.status === 429) return { report: null, error: (await getTranslations("Reports"))("download.tooMany") };
        const t = await getTranslations("Errors");
        const key = `codes.${error.code}` as Parameters<typeof t.has>[0];
        return { report: null, error: t.has(key) ? t(key) : (await getTranslations("Reports"))("error") };
    }
}
