"use client";

import { useFormatter, useTranslations } from "next-intl";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { FREQUENCY_SORT_FIELDS, type FrequencyFigures, type FrequencyMinistry } from "@/features/reports/schemas";
import { ReportCardSort } from "../report-card-sort";

const COUNTS = ["services", "target", "filled", "vacant", "overTarget", "confirmed", "pending", "declined"] as const;
const RATES = ["confirmationRate", "declineRate"] as const;

/** A table row: a Ministry, or one of its Positions beneath it. */
type FrequencyRow = FrequencyFigures &
    (
        | { kind: "ministry"; key: string; ministry: FrequencyMinistry }
        | { kind: "position"; key: string; ministry: FrequencyMinistry; name: string | null }
    );

function rowsOf(ministries: FrequencyMinistry[]): FrequencyRow[] {
    return ministries.flatMap((ministry) => [
        { ...ministry, kind: "ministry" as const, key: ministry.id, ministry },
        ...ministry.positions.map((position) => ({
            ...position,
            kind: "position" as const,
            key: `${ministry.id}:${position.positionId}`,
            ministry,
            name: position.name,
        })),
    ]);
}

/** Which Ministry or Position a row is about; a Position is indented under its Ministry. */
function NameCell({ row }: { row: FrequencyRow }) {
    const t = useTranslations("Reports");
    const tPositions = useTranslations("Positions");
    if (row.kind === "position") {
        return (
            <span className="pl-5 text-muted-foreground">
                <span className="sr-only">{t("frequency.positionOf", { ministry: row.ministry.name })}: </span>
                {row.name ?? tPositions("implicit")}
            </span>
        );
    }
    return (
        <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{row.ministry.name}</span>
            {row.ministry.deleted && <Badge variant="secondary">{t("deleted")}</Badge>}
        </span>
    );
}

function Rate({ value }: { value: number | null }) {
    const t = useTranslations("Reports.frequency");
    const format = useFormatter();
    if (value === null) {
        return (
            <span className="text-muted-foreground">
                <span aria-hidden="true">{t("noRateMark")}</span>
                <span className="sr-only">{t("noRate")}</span>
            </span>
        );
    }
    return <span className="tabular-nums">{format.number(value, { style: "percent", maximumFractionDigits: 1 })}</span>;
}

function Count({ value }: { value: number }) {
    const format = useFormatter();
    return <span className="tabular-nums">{format.number(value)}</span>;
}

function Header({ column }: { column: "name" | (typeof COUNTS)[number] | (typeof RATES)[number] }) {
    const t = useTranslations("Reports.frequency.columns");
    return t(column);
}

const columns: DataTableColumn<FrequencyRow>[] = [
    { id: "name", header: () => <Header column="name" />, cell: ({ row }) => <NameCell row={row.original} /> },
    ...COUNTS.map((count): DataTableColumn<FrequencyRow> => ({
        id: count,
        header: () => <Header column={count} />,
        cell: ({ row }) => <Count value={row.original[count]} />,
    })),
    ...RATES.map((rate): DataTableColumn<FrequencyRow> => ({
        id: rate,
        header: () => <Header column={rate} />,
        cell: ({ row }) => <Rate value={row.original[rate]} />,
    })),
];

/** Frequency per Ministry: Ministries sorted by the service through `sort` in the address, each with its Positions beneath; one card per Ministry on a phone. */
export function FrequencyTable({ ministries, sort }: { ministries: FrequencyMinistry[]; sort: string }) {
    const t = useTranslations("Reports");
    const tPositions = useTranslations("Positions");
    const rows = rowsOf(ministries);
    const hasNoRate = rows.some((row) => row.confirmationRate === null || row.declineRate === null);
    const sortOptions = [
        { value: "name", label: t("frequency.columns.name") },
        ...COUNTS.map((count) => ({ value: count, label: t(`frequency.columns.${count}`) })),
        ...RATES.map((rate) => ({ value: rate, label: t(`frequency.columns.${rate}`) })),
    ];
    return (
        <>
            <div className="hidden sm:block">
                <AddressDataTable
                    columns={columns}
                    data={rows}
                    emptyMessage={t("empty")}
                    sort={{ value: sort, fields: FREQUENCY_SORT_FIELDS }}
                />
            </div>
            <div className="flex flex-col gap-2 sm:hidden">
                <ReportCardSort sort={sort} options={sortOptions} />
                <ul className="flex flex-col gap-2">
                    {ministries.length === 0 && <li className="text-sm text-muted-foreground">{t("empty")}</li>}
                    {ministries.map((ministry) => (
                        <li
                            key={ministry.id}
                            className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-base [content-visibility:auto]"
                            style={{ containIntrinsicBlockSize: "auto 220px" }}>
                            <NameCell row={{ ...ministry, kind: "ministry", key: ministry.id, ministry }} />
                            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-muted-foreground">
                                {COUNTS.map((count) => (
                                    <div key={count} className="flex justify-between gap-2">
                                        <dt>{t(`frequency.columns.${count}`)}</dt>
                                        <dd className="text-foreground">
                                            <Count value={ministry[count]} />
                                        </dd>
                                    </div>
                                ))}
                                {RATES.map((rate) => (
                                    <div key={rate} className="flex justify-between gap-2">
                                        <dt>{t(`frequency.columns.${rate}`)}</dt>
                                        <dd className="text-foreground">
                                            <Rate value={ministry[rate]} />
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                            {ministry.positions.length > 0 && (
                                <ul className="flex flex-col gap-0.5 border-t pt-2 text-muted-foreground">
                                    {ministry.positions.map((position) => (
                                        <li key={position.positionId} className="flex justify-between gap-2">
                                            <span>{position.name ?? tPositions("implicit")}</span>
                                            <span className="text-foreground tabular-nums">
                                                {t("frequency.positionFigures", { filled: position.filled, target: position.target })}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </li>
                    ))}
                </ul>
            </div>
            {hasNoRate && (
                <p className="text-sm text-muted-foreground">{t("frequency.noRateLegend", { mark: t("frequency.noRateMark") })}</p>
            )}
        </>
    );
}
