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

type Column = "name" | "slug" | "country" | "administrators" | "status" | "createdAt" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Churches");
    return t(column);
}

function DateTime({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, { dateStyle: "short" });
}

function StatusBadge({ active }: { active: boolean }) {
    const t = useTranslations("Churches");
    return <Badge variant={active ? "outline" : "destructive"}>{active ? t("active") : t("inactive")}</Badge>;
}

/** A Church with no administrator needs the Instance administrator to name one: it stands out */
function AdministratorCount({ count }: { count: number }) {
    const t = useTranslations("Churches");
    return count > 0 ? count : <Badge variant="destructive">{t("noAdministrator")}</Badge>;
}

export function ChurchesTable({ data, pagination, sort, countryNames, emptyMessage }: ChurchesTableProps) {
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
            accessorKey: "slug",
            header: () => <Header column="slug" />,
            cell: ({ row }) => <span className="font-mono text-sm">{pathOf(row.original.slug)}</span>,
        },
        {
            accessorKey: "country",
            header: () => <Header column="country" />,
            cell: ({ row }) => countryNames[row.original.country] ?? row.original.country,
        },
        {
            accessorKey: "administratorCount",
            header: () => <Header column="administrators" />,
            cell: ({ row }) => <AdministratorCount count={row.original.administratorCount} />,
        },
        {
            accessorKey: "active",
            header: () => <Header column="status" />,
            cell: ({ row }) => <StatusBadge active={row.original.active} />,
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
