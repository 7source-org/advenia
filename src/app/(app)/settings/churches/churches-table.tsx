"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import type { MyChurch } from "@/features/privacy/schemas";
import type { Paginated } from "@/lib/api/pagination";
export function MyChurchesTable({ churches }: { churches: Paginated<MyChurch> }) {
    const t = useTranslations("MyChurches");
    const consent = useTranslations("Consent");
    const columns: DataTableColumn<MyChurch>[] = [
        {
            id: "church",
            accessorFn: (row) => row.church.name,
            header: () => t("church"),
            cell: ({ row }) => (
                <Link className="underline underline-offset-2" href={`/settings/churches/${row.original.church.id}`}>
                    {row.original.church.name}
                </Link>
            ),
        },
        { accessorKey: "active", header: () => t("status"), cell: ({ row }) => t(row.original.active ? "active" : "inactive") },
        {
            id: "consent",
            accessorFn: (row) => row.consent.state,
            header: () => t("consent"),
            cell: ({ row }) => consent(`states.${row.original.consent.state}`),
        },
    ];
    return <DataTable columns={columns} data={churches.data} serverPagination={churches.pagination} emptyMessage={t("empty")} />;
}
