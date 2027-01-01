"use client";

import { useFormatter, useTranslations } from "next-intl";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { PARTICIPATION_SORT_FIELDS, type ParticipationRow } from "@/features/reports/schemas";
import { ReportCardSort } from "../report-card-sort";

const COUNTS = ["served", "confirmedUpcoming", "pendingOrNoResponse", "declined"] as const;

/** Who a row is about, with their marks: a person, or the folded "Removed person" / "Awaiting consent" row. */
function PersonCell({ row }: { row: ParticipationRow }) {
    const tPeople = useTranslations("People");
    const tSchedules = useTranslations("Schedules");
    if (!row.person) {
        return (
            <span className="text-muted-foreground italic">
                {row.removed ? tSchedules("removedPerson") : tSchedules("awaitingConsent")}
            </span>
        );
    }
    return (
        <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{row.person.name}</span>
            {row.person.guest && <Badge variant="outline">{tPeople("badgeGuest")}</Badge>}
            {row.person.inactive && <Badge variant="secondary">{tPeople("badgeInactive")}</Badge>}
        </span>
    );
}

function Count({ value }: { value: number }) {
    const format = useFormatter();
    return <span className="tabular-nums">{format.number(value)}</span>;
}

function Header({ column }: { column: "person" | (typeof COUNTS)[number] }) {
    const t = useTranslations("Reports.participation.columns");
    return t(column);
}

const columns: DataTableColumn<ParticipationRow>[] = [
    { id: "name", header: () => <Header column="person" />, cell: ({ row }) => <PersonCell row={row.original} /> },
    ...COUNTS.map((count): DataTableColumn<ParticipationRow> => ({
        id: count,
        header: () => <Header column={count} />,
        cell: ({ row }) => <Count value={row.original[count]} />,
    })),
];

/** Participation per Person: a table sorted by the service through `sort` in the address; one card per row on a phone. */
export function ParticipationTable({ rows, sort }: { rows: ParticipationRow[]; sort: string }) {
    const t = useTranslations("Reports");
    const sortOptions = [
        { value: "name", label: t("participation.columns.person") },
        ...COUNTS.map((count) => ({ value: count, label: t(`participation.columns.${count}`) })),
    ];
    return (
        <>
            <div className="hidden sm:block">
                <AddressDataTable
                    columns={columns}
                    data={rows}
                    emptyMessage={t("empty")}
                    sort={{ value: sort, fields: PARTICIPATION_SORT_FIELDS }}
                />
            </div>
            <div className="flex flex-col gap-2 sm:hidden">
                <ReportCardSort sort={sort} options={sortOptions} />
                <ul className="flex flex-col gap-2">
                    {rows.length === 0 && <li className="text-sm text-muted-foreground">{t("empty")}</li>}
                    {rows.map((row, index) => (
                        <li
                            key={row.person?.id ?? `folded-${index}`}
                            className="flex flex-col gap-1 rounded-lg border bg-card p-3 text-base [content-visibility:auto]"
                            style={{ containIntrinsicBlockSize: "auto 120px" }}>
                            <PersonCell row={row} />
                            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-muted-foreground">
                                {COUNTS.map((count) => (
                                    <div key={count} className="flex justify-between gap-2">
                                        <dt>{t(`participation.columns.${count}`)}</dt>
                                        <dd className="text-foreground">
                                            <Count value={row[count]} />
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </li>
                    ))}
                </ul>
            </div>
        </>
    );
}
