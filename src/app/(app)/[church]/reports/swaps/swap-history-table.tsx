"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import {
    SWAP_HISTORY_SORT_FIELDS,
    type SwapHistoryAssignment,
    type ReportParty,
    type SwapHistoryQuery,
    type SwapHistoryRow,
} from "@/features/reports/schemas";

/** A party of a request with their marks, or "Removed person" / "Awaiting consent". */
function PartyCell({ party }: { party: ReportParty }) {
    const tPeople = useTranslations("People");
    const tSchedules = useTranslations("Schedules");
    if (!party.person) {
        return (
            <span className="text-muted-foreground italic">
                {party.removed ? tSchedules("removedPerson") : tSchedules("awaitingConsent")}
            </span>
        );
    }
    return (
        <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{party.person.name}</span>
            {party.person.guest && <Badge variant="outline">{tPeople("badgeGuest")}</Badge>}
            {party.person.inactive && <Badge variant="secondary">{tPeople("badgeInactive")}</Badge>}
        </span>
    );
}

/** An Assignment of a request: its Service, the Service's date and hours, and its Position as published. */
function AssignmentCell({ assignment }: { assignment: SwapHistoryAssignment | null }) {
    const t = useTranslations("Reports.swaps");
    const tPositions = useTranslations("Positions");
    const tHistory = useTranslations("History");
    const format = useFormatter();
    if (!assignment) return <span className="text-muted-foreground">{t("handoverOnly")}</span>;
    const { service } = assignment;
    const date = format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
    return (
        <span className="flex flex-col">
            <span>{service.name}</span>
            <span className="text-xs text-muted-foreground">
                {t("assignment", {
                    date,
                    hours: service.endsNextDay
                        ? tHistory("overnightHours", { start: service.startTime, end: service.endTime })
                        : tHistory("hours", { start: service.startTime, end: service.endTime }),
                    position: assignment.positionName ?? tPositions("implicit"),
                })}
            </span>
        </span>
    );
}

/** The request's outcome, with why it is Void. */
function OutcomeCell({ row }: { row: SwapHistoryRow }) {
    const tSwaps = useTranslations("Swaps");
    return (
        <span className="flex flex-col gap-1">
            <Badge variant={row.outcome === "accepted" ? "default" : row.outcome === "pending" ? "outline" : "secondary"}>
                {tSwaps(`status.${row.outcome}`)}
            </Badge>
            {row.voidReason && <span className="text-xs text-muted-foreground">{tSwaps(`voidReason.${row.voidReason}`)}</span>}
        </span>
    );
}

function useInstant(timeZone: string) {
    const format = useFormatter();
    return (iso: string | null) =>
        iso === null ? "—" : format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone });
}

type Column = "requestedAt" | "kind" | "outcome" | "ministry" | "requester" | "recipient" | "resolvedAt" | "reason";

function Header({ column }: { column: `columns.${Column}` | "gives" | "takes" }) {
    const t = useTranslations("Reports.swaps");
    return t(column);
}

function Instant({ value, timeZone }: { value: string | null; timeZone: string }) {
    return useInstant(timeZone)(value);
}

function Kind({ kind }: { kind: SwapHistoryRow["kind"] }) {
    const t = useTranslations("Swaps");
    return t(`kind.${kind}`);
}

function MinistryName({ ministry }: { ministry: SwapHistoryRow["ministry"] }) {
    const t = useTranslations("Reports");
    return ministry.deleted ? t("deletedMinistry", { name: ministry.name }) : ministry.name;
}

const columnsFor = (timeZone: string, withReason: boolean): DataTableColumn<SwapHistoryRow>[] => [
    {
        id: "requestedAt",
        header: () => <Header column="columns.requestedAt" />,
        cell: ({ row }) => <Instant value={row.original.requestedAt} timeZone={timeZone} />,
    },
    { id: "kind", header: () => <Header column="columns.kind" />, cell: ({ row }) => <Kind kind={row.original.kind} /> },
    { id: "outcome", header: () => <Header column="columns.outcome" />, cell: ({ row }) => <OutcomeCell row={row.original} /> },
    {
        id: "ministry",
        header: () => <Header column="columns.ministry" />,
        cell: ({ row }) => <MinistryName ministry={row.original.ministry} />,
    },
    {
        id: "requester",
        header: () => <Header column="columns.requester" />,
        cell: ({ row }) => <PartyCell party={row.original.requester} />,
    },
    {
        id: "serviceDate",
        header: () => <Header column="gives" />,
        cell: ({ row }) => <AssignmentCell assignment={row.original.requesterAssignment} />,
    },
    {
        id: "recipient",
        header: () => <Header column="columns.recipient" />,
        cell: ({ row }) => <PartyCell party={row.original.recipient} />,
    },
    {
        id: "target",
        header: () => <Header column="takes" />,
        cell: ({ row }) => <AssignmentCell assignment={row.original.targetAssignment} />,
    },
    {
        id: "resolvedAt",
        header: () => <Header column="columns.resolvedAt" />,
        cell: ({ row }) => <Instant value={row.original.resolvedAt} timeZone={timeZone} />,
    },
    ...(withReason
        ? [
              {
                  id: "reason",
                  header: () => <Header column="columns.reason" />,
                  cell: ({ row }) => <span className="whitespace-pre-wrap">{row.original.reason ?? ""}</span>,
              } satisfies DataTableColumn<SwapHistoryRow>,
          ]
        : []),
];

/**
 * Swap history: a table sorted by the service through `sort` in the address (no totals); one card per request on a
 * phone. Instants in the Church's time zone; the reason column only when the viewer may read reasons.
 */
export function SwapHistoryTable({ rows, sort, timeZone }: { rows: SwapHistoryRow[]; sort: SwapHistoryQuery["sort"]; timeZone: string }) {
    const t = useTranslations("Reports");
    const tSwaps = useTranslations("Swaps");
    const instant = useInstant(timeZone);
    const withReason = rows.some((row) => "reason" in row);
    const columns = useMemo(() => columnsFor(timeZone, withReason), [timeZone, withReason]);
    return (
        <>
            <div className="hidden sm:block">
                <DataTable
                    columns={columns}
                    data={rows}
                    pageSize={Math.max(rows.length, 1)}
                    emptyMessage={t("swaps.empty")}
                    serverSort={{ value: sort, fields: SWAP_HISTORY_SORT_FIELDS }}
                />
            </div>
            <ul className="flex flex-col gap-2 sm:hidden">
                {rows.length === 0 && <li className="text-sm text-muted-foreground">{t("swaps.empty")}</li>}
                {rows.map((row) => (
                    <li key={row.id} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
                        <div className="flex items-start justify-between gap-2">
                            <span className="font-medium">
                                {tSwaps(`kind.${row.kind}`)} ·{" "}
                                {row.ministry.deleted ? t("deletedMinistry", { name: row.ministry.name }) : row.ministry.name}
                            </span>
                            <OutcomeCell row={row} />
                        </div>
                        <dl className="grid gap-1.5">
                            <div>
                                <dt className="text-xs text-muted-foreground">{t("swaps.columns.requester")}</dt>
                                <dd className="flex flex-col gap-0.5">
                                    <PartyCell party={row.requester} />
                                    <AssignmentCell assignment={row.requesterAssignment} />
                                </dd>
                            </div>
                            <div>
                                <dt className="text-xs text-muted-foreground">{t("swaps.columns.recipient")}</dt>
                                <dd className="flex flex-col gap-0.5">
                                    <PartyCell party={row.recipient} />
                                    <AssignmentCell assignment={row.targetAssignment} />
                                </dd>
                            </div>
                            <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                                <dt>{t("swaps.columns.requestedAt")}</dt>
                                <dd>{instant(row.requestedAt)}</dd>
                            </div>
                            <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                                <dt>{t("swaps.columns.resolvedAt")}</dt>
                                <dd>{instant(row.resolvedAt)}</dd>
                            </div>
                            {row.reason && (
                                <div>
                                    <dt className="text-xs text-muted-foreground">{t("swaps.columns.reason")}</dt>
                                    <dd className="whitespace-pre-wrap">{row.reason}</dd>
                                </div>
                            )}
                        </dl>
                    </li>
                ))}
            </ul>
        </>
    );
}
