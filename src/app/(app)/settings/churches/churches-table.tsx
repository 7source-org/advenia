"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { NothingYet } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import type { MyChurch } from "@/features/privacy/schemas";
import type { Paginated } from "@/lib/api/pagination";

function Header({ column }: { column: "church" | "status" | "consent" }) {
    const t = useTranslations("MyChurches");
    return t(column);
}

function Status({ active }: { active: boolean }) {
    const t = useTranslations("MyChurches");
    return <Badge variant={active ? "outline" : "destructive"}>{t(active ? "active" : "inactive")}</Badge>;
}

function ConsentState({ state }: { state: MyChurch["consent"]["state"] }) {
    const t = useTranslations("Consent");
    return <Badge variant="outline">{t(`states.${state}`)}</Badge>;
}

const columns: DataTableColumn<MyChurch>[] = [
    {
        id: "church",
        accessorFn: (row) => row.church.name,
        header: () => <Header column="church" />,
        cell: ({ row }) => (
            <Link className="font-medium underline-offset-4 hover:underline" href={`/settings/churches/${row.original.church.id}`}>
                {row.original.church.name}
            </Link>
        ),
    },
    { accessorKey: "active", header: () => <Header column="status" />, cell: ({ row }) => <Status active={row.original.active} /> },
    {
        id: "consent",
        accessorFn: (row) => row.consent.state,
        header: () => <Header column="consent" />,
        cell: ({ row }) => <ConsentState state={row.original.consent.state} />,
    },
];

export function MyChurchesTable({ churches }: { churches: Paginated<MyChurch> }) {
    const t = useTranslations("MyChurches");
    return (
        <AddressDataTable
            columns={columns}
            data={churches.data}
            pagination={churches.pagination}
            emptyMessage={<NothingYet>{t("empty")}</NothingYet>}
        />
    );
}
