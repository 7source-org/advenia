import { getFormatter, getTranslations } from "next-intl/server";
import { FileDownload } from "@/components/file-download";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ChurchUsageReport, InstanceUsageReport, UsageFigures } from "@/features/assistant/schemas";

type Row = UsageFigures & { label: string };

/**
 * A usage and cost report: its period, its totals and each breakdown, with its files. A missing cost reads
 * "Unavailable", never zero, and a total a missing cost belongs to is marked "Incomplete".
 */
export async function UsageReport({ report, path }: { report: ChurchUsageReport | InstanceUsageReport; path: string }) {
    const t = await getTranslations("AssistantUsage");
    const format = await getFormatter();
    const money = (value: number) => format.number(value, { style: "currency", currency: report.currency });
    const cost = (row: UsageFigures) => (row.cost === null ? t("unavailable") : money(row.cost));
    const status = (row: UsageFigures) =>
        row.cost === null ? null : row.incomplete ? t("incomplete") : row.estimated ? t("estimated") : null;
    const query = `?from=${report.from}&to=${report.to}`;
    const instance = "instance" in report ? report : null;
    const sections: { key: string; title: string; rows: Row[] }[] = [
        ...(instance
            ? [
                  {
                      key: "churches",
                      title: t("sections.churches"),
                      rows: [
                          { ...instance.instance, label: t("groups.instance") },
                          ...instance.churches.map((row) => ({
                              ...row,
                              label: row.deleted ? t("deletedChurch", { name: row.name }) : row.name,
                          })),
                      ],
                  },
              ]
            : []),
        { key: "monthly", title: t("sections.monthly"), rows: report.monthly.map((row) => ({ ...row, label: row.month })) },
        {
            key: "daily",
            title: t("sections.daily"),
            rows: report.daily.map((row) => ({
                ...row,
                label: format.dateTime(new Date(`${row.date}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" }),
            })),
        },
        {
            key: "models",
            title: t("sections.models"),
            rows: report.models.map((row) => ({ ...row, label: `${row.provider} · ${row.model}` })),
        },
        {
            key: "channels",
            title: t("sections.channels"),
            rows: report.channels.map((row) => ({ ...row, label: t(`channels.${row.channel as "web"}`) })),
        },
        {
            key: "features",
            title: t("sections.features"),
            rows: report.features.map((row) => ({ ...row, label: t(`features.${row.feature as "conversation"}`) })),
        },
    ];
    return (
        <div className="space-y-5">
            <form method="get" className="flex flex-wrap items-end gap-3" aria-label={t("period")}>
                <Field className="w-auto">
                    <FieldLabel htmlFor="usage-from">{t("from")}</FieldLabel>
                    <Input id="usage-from" name="from" type="date" required defaultValue={report.from} />
                </Field>
                <Field className="w-auto">
                    <FieldLabel htmlFor="usage-to">{t("to")}</FieldLabel>
                    <Input id="usage-to" name="to" type="date" required defaultValue={report.to} />
                </Field>
                <Button type="submit" variant="outline">
                    {t("show")}
                </Button>
                <div className="ms-auto flex flex-wrap gap-2">
                    {(["pdf", "xlsx", "csv"] as const).map((file) => (
                        <FileDownload key={file} path={path + query} format={file} fallbackName={`assistant-usage.${file}`} />
                    ))}
                </div>
            </form>
            <p className="text-sm text-muted-foreground">{t("currency", { currency: report.currency })}</p>
            {report.total.incomplete && (
                <p role="note" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm">
                    {t("incompleteNotice")}
                </p>
            )}
            <dl aria-label={t("total")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                    { label: t("columns.requests"), value: format.number(report.total.requests) },
                    { label: t("columns.tokens"), value: format.number(report.total.tokens) },
                    { label: t("columns.audio"), value: format.number(report.total.audioSeconds / 60, { maximumFractionDigits: 1 }) },
                    { label: t("columns.cost"), value: cost(report.total), note: status(report.total) },
                ].map((item) => (
                    <div key={item.label} className="flex flex-col gap-1 rounded-xl border bg-card p-3">
                        <dt className="text-xs text-muted-foreground">{item.label}</dt>
                        <dd className="text-2xl font-semibold tabular-nums">{item.value}</dd>
                        {item.note && <dd className="text-xs font-medium">{item.note}</dd>}
                    </div>
                ))}
            </dl>
            {sections.map((section) => (
                <Card key={section.key}>
                    <CardHeader>
                        <CardTitle role="heading" aria-level={2}>
                            {section.title}
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        {section.rows.length ? (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>{t("columns.item")}</TableHead>
                                        <TableHead className="text-end">{t("columns.requests")}</TableHead>
                                        <TableHead className="text-end">{t("columns.tokens")}</TableHead>
                                        <TableHead className="text-end">{t("columns.input")}</TableHead>
                                        <TableHead className="text-end">{t("columns.output")}</TableHead>
                                        <TableHead className="text-end">{t("columns.cached")}</TableHead>
                                        <TableHead className="text-end">{t("columns.cost")}</TableHead>
                                        <TableHead>{t("columns.status")}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {section.rows.map((row) => (
                                        <TableRow key={row.label}>
                                            <TableCell>{row.label}</TableCell>
                                            <TableCell className="text-end tabular-nums">{format.number(row.requests)}</TableCell>
                                            <TableCell className="text-end tabular-nums">{format.number(row.tokens)}</TableCell>
                                            <TableCell className="text-end tabular-nums">{format.number(row.inputTokens)}</TableCell>
                                            <TableCell className="text-end tabular-nums">{format.number(row.outputTokens)}</TableCell>
                                            <TableCell className="text-end tabular-nums">{format.number(row.cachedTokens)}</TableCell>
                                            <TableCell className="text-end tabular-nums">{cost(row)}</TableCell>
                                            <TableCell>{status(row)}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        ) : (
                            <p className="text-sm text-muted-foreground">{t("empty")}</p>
                        )}
                    </CardContent>
                </Card>
            ))}
        </div>
    );
}
