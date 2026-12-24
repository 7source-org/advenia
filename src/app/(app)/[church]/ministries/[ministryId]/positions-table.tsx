"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { POSITION_SORT_FIELDS, type ListPositionsQuery, type Position } from "@/features/positions/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { ArchivePositionButton } from "./archive-position-button";
import { PositionDialog } from "./position-dialog";

type Row = Pick<Position, "id" | "name" | "defaultCoverage"> & { version: string };
type Props = Paginated<Row> & { churchId: string; ministryId: string; canManage: boolean; sort: ListPositionsQuery["sort"] };

function Header({ column }: { column: "name" | "defaultCoverage" | "actions" }) {
    const t = useTranslations("Positions");
    return t(column);
}

function Name({ name }: { name: string | null }) {
    const t = useTranslations("Positions");
    return name ?? t("implicit");
}

function Coverage({ value }: { value: number }) {
    const format = useFormatter();
    return format.number(value);
}

const columnsFor = (churchId: string, ministryId: string, canManage: boolean): DataTableColumn<Row>[] => [
    { accessorKey: "name", header: () => <Header column="name" />, cell: ({ row }) => <Name name={row.original.name} /> },
    {
        accessorKey: "defaultCoverage",
        header: () => <Header column="defaultCoverage" />,
        cell: ({ row }) => <Coverage value={row.original.defaultCoverage} />,
    },
    ...(canManage
        ? [
              {
                  id: "actions",
                  header: () => <Header column="actions" />,
                  cell: ({ row }) => {
                      const { id, name, defaultCoverage, version } = row.original;
                      if (!name) return null;
                      return (
                          <div className="flex flex-wrap gap-2">
                              <PositionDialog
                                  churchId={churchId}
                                  ministryId={ministryId}
                                  current={{ id, name, defaultCoverage, version }}
                              />
                              <ArchivePositionButton churchId={churchId} ministryId={ministryId} id={id} name={name} version={version} />
                          </div>
                      );
                  },
              } satisfies DataTableColumn<Row>,
          ]
        : []),
];

export function PositionsTable({ churchId, ministryId, canManage, data, pagination, sort }: Props) {
    const t = useTranslations("Positions");
    const columns = useMemo(() => columnsFor(churchId, ministryId, canManage), [churchId, ministryId, canManage]);
    return (
        <AddressDataTable
            columns={columns}
            data={data}
            emptyMessage={t("emptyPage")}
            pagination={pagination}
            sort={{ value: sort, fields: POSITION_SORT_FIELDS }}
        />
    );
}
