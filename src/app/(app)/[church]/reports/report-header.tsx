import { useFormatter } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReportKind } from "@/features/reports/schemas";
import { ReportDownload } from "@/components/report-download";

/** A Report's title and description, with its downloads beside them (`path`: its route, with the filters on screen). */
export async function ReportHeader({ path, kind }: { path: string; kind: ReportKind }) {
    const t = await getTranslations("Reports");
    return (
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
                <h2 className="text-xl font-semibold">{t(`kinds.${kind}.title`)}</h2>
                <p className="max-w-prose text-sm text-muted-foreground">{t(`kinds.${kind}.description`)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
                {(["pdf", "xlsx", "csv"] as const).map((format) => (
                    <ReportDownload key={format} path={path} format={format} fallbackName={`${kind}.${format}`} />
                ))}
            </div>
        </div>
    );
}

/** The summary figures above a Report's table. */
export function ReportTotals({ label, items }: { label: string; items: { label: string; value: string | number }[] }) {
    const format = useFormatter();
    return (
        <dl aria-label={label} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {items.map((item) => (
                <div key={item.label} className="flex flex-col gap-1 rounded-xl border bg-card p-3">
                    <dt className="text-xs text-muted-foreground">{item.label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums">
                        {typeof item.value === "number" ? format.number(item.value) : item.value}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
