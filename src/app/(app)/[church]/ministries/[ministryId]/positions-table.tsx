"use client";

import { useFormatter, useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { POSITION_SORT_FIELDS, type ListPositionsQuery, type Position } from "@/features/positions/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { ArchivePositionButton } from "./archive-position-button";
import { PositionDialog } from "./position-dialog";

type Row = Pick<Position, "id" | "name" | "defaultCoverage"> & { version: string };
type Props = Paginated<Row> & { churchId: string; ministryId: string; canManage: boolean; sort: ListPositionsQuery["sort"] };

export function PositionsTable({ churchId, ministryId, canManage, data, pagination, sort }: Props) {
    const t = useTranslations("Positions");
    const format = useFormatter();
    const columns: DataTableColumn<Row>[] = [
        { accessorKey: "name", header: () => t("name"), cell: ({ row }) => row.original.name ?? t("implicit") },
        {
            accessorKey: "defaultCoverage",
            header: () => t("defaultCoverage"),
            cell: ({ row }) => format.number(row.original.defaultCoverage),
        },
    ];
    if (canManage) {
        columns.push({
            id: "actions",
            header: () => t("actions"),
            cell: ({ row }) => {
                const { id, name, defaultCoverage, version } = row.original;
                if (!name) return null;
                return (
                    <div className="flex flex-wrap gap-2">
                        <PositionDialog churchId={churchId} ministryId={ministryId} current={{ id, name, defaultCoverage, version }} />
                        <ArchivePositionButton churchId={churchId} ministryId={ministryId} id={id} name={name} version={version} />
                    </div>
                );
            },
        });
    }

    return (
        <DataTable
            columns={columns}
            data={data}
            emptyMessage={t("emptyPage")}
            serverPagination={pagination}
            serverSort={{ value: sort, fields: POSITION_SORT_FIELDS }}
        />
    );
}
