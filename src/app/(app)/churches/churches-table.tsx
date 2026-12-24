"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import type { Paginated } from "@/lib/api/pagination";
import { ChurchActions } from "./church-actions";
import type { ChurchRow } from "./church-row";

type ChurchesTableProps = {
    data: ChurchRow[];
    pagination: Paginated<ChurchRow>["pagination"];
    /** Current `sort` of the list query */
    sort: string;
    /** Country names in the reader's language, by code */
    countryNames: Record<string, string>;
    emptyMessage: string;
};

type Row = ChurchRow & { countryName: string };

const pathOf = (slug: string) => `/${slug}`;

type Column = "name" | "activePersons" | "administrators" | "status" | "country" | "slug" | "createdAt" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Churches");
    return t(column);
}

function DateTime({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, { dateStyle: "short" });
}

function StatusBadge({ church: { active, importedAt } }: { church: ChurchRow }) {
    const t = useTranslations("Churches");
    return (
        <Badge variant={active ? "outline" : "destructive"}>
            {active ? t("active") : importedAt ? t("importedInactive") : t("inactive")}
        </Badge>
    );
}

function ActivePersonCount({ count }: { count: number }) {
    const format = useFormatter();
    return <span className="tabular-nums">{format.number(count)}</span>;
}

/** A Church with no administrator needs the Instance administrator to name one: it stands out */
function AdministratorCount({ count }: { count: number }) {
    const t = useTranslations("Churches");
    const format = useFormatter();
    return count > 0 ? (
        <span className="tabular-nums">{format.number(count)}</span>
    ) : (
        <Badge variant="destructive">{t("noAdministrator")}</Badge>
    );
}

function WhatsAppHeader() {
    const t = useTranslations("WhatsApp");
    return t("tab");
}

function WhatsAppStatus({ summary }: { summary: ChurchRow["whatsApp"] }) {
    const t = useTranslations("WhatsApp");
    if (!summary) return null;
    return (
        <div className="flex flex-col items-start gap-1">
            <Badge variant={summary.status === "connected" ? "default" : "outline"}>{t(summary.status)}</Badge>
            {summary.provider !== "off" && <span className="text-muted-foreground">{t(summary.provider)}</span>}
        </div>
    );
}

const columns: DataTableColumn<Row>[] = [
    {
        accessorKey: "name",
        header: () => <Header column="name" />,
        // No prefetch: opening a Church records the visit (src/app/(app)/[church]/current-church.ts)
        cell: ({ row }) => (
            <Link href={pathOf(row.original.slug)} prefetch={false} className="font-medium underline-offset-4 hover:underline">
                {row.original.name}
            </Link>
        ),
    },
    {
        accessorKey: "activePersonCount",
        header: () => <Header column="activePersons" />,
        cell: ({ row }) => <ActivePersonCount count={row.original.activePersonCount} />,
    },
    {
        accessorKey: "administratorCount",
        header: () => <Header column="administrators" />,
        cell: ({ row }) => <AdministratorCount count={row.original.administratorCount} />,
    },
    {
        accessorKey: "active",
        header: () => <Header column="status" />,
        cell: ({ row }) => <StatusBadge church={row.original} />,
    },
    {
        id: "whatsapp",
        header: () => <WhatsAppHeader />,
        cell: ({ row }) => <WhatsAppStatus summary={row.original.whatsApp} />,
    },
    {
        accessorKey: "country",
        header: () => <Header column="country" />,
        cell: ({ row }) => row.original.countryName,
    },
    {
        accessorKey: "slug",
        header: () => <Header column="slug" />,
        cell: ({ row }) => <span className="font-mono text-sm">{pathOf(row.original.slug)}</span>,
    },
    {
        accessorKey: "createdAt",
        header: () => <Header column="createdAt" />,
        cell: ({ row }) => <DateTime value={row.original.createdAt} />,
    },
    { id: "actions", header: () => <Header column="actions" />, cell: ({ row }) => <ChurchActions church={row.original} /> },
];

export function ChurchesTable({ data, pagination, sort, countryNames, emptyMessage }: ChurchesTableProps) {
    // In the data, not in the columns: the page sends a new `countryNames` on every refresh
    const rows = useMemo(
        () => data.map((church): Row => ({ ...church, countryName: countryNames[church.country] ?? church.country })),
        [data, countryNames],
    );
    return (
        <AddressDataTable
            columns={columns}
            data={rows}
            emptyMessage={emptyMessage}
            pagination={pagination}
            sort={{ value: sort, fields: ["name", "slug", "country", "createdAt"] }}
        />
    );
}
