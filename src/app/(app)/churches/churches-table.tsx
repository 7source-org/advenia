"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import type { ChurchListItem } from "@/features/churches/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { ChurchActions } from "./church-actions";

type ChurchesTableProps = {
    data: ChurchListItem[];
    pagination: Paginated<ChurchListItem>["pagination"];
    /** Current `sort` of the list query */
    sort: string;
    /** Country names in the reader's language, by code */
    countryNames: Record<string, string>;
    emptyMessage: string;
};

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

function StatusBadge({ church: { active, importedAt } }: { church: ChurchListItem }) {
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

export function ChurchesTable({ data, pagination, sort, countryNames, emptyMessage }: ChurchesTableProps) {
    const t = useTranslations("WhatsApp");
    const columns: DataTableColumn<ChurchListItem>[] = [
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
            header: t("tab"),
            cell: ({ row }) => {
                const summary = row.original.whatsApp;
                if (!summary) return null;
                return (
                    <div className="flex flex-col items-start gap-1">
                        <Badge variant={summary.status === "connected" ? "default" : "outline"}>{t(summary.status)}</Badge>
                        {summary.provider !== "off" && <span className="text-muted-foreground">{t(summary.provider)}</span>}
                    </div>
                );
            },
        },
        {
            accessorKey: "country",
            header: () => <Header column="country" />,
            cell: ({ row }) => countryNames[row.original.country] ?? row.original.country,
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

    return (
        <DataTable
            columns={columns}
            data={data}
            emptyMessage={emptyMessage}
            serverPagination={pagination}
            serverSort={{ value: sort, fields: ["name", "slug", "country", "createdAt"] }}
        />
    );
}
