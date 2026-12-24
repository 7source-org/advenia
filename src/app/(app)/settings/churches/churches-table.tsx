"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import type { MyChurch } from "@/features/privacy/schemas";
import type { Paginated } from "@/lib/api/pagination";

function Header({ column }: { column: "church" | "status" | "consent" }) {
    const t = useTranslations("MyChurches");
    return t(column);
}

function Status({ active }: { active: boolean }) {
    const t = useTranslations("MyChurches");
    return t(active ? "active" : "inactive");
}

function ConsentState({ state }: { state: MyChurch["consent"]["state"] }) {
    const t = useTranslations("Consent");
    return t(`states.${state}`);
}

const columns: DataTableColumn<MyChurch>[] = [
    {
        id: "church",
        accessorFn: (row) => row.church.name,
        header: () => <Header column="church" />,
        cell: ({ row }) => (
            <Link className="underline underline-offset-2" href={`/settings/churches/${row.original.church.id}`}>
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
    return <AddressDataTable columns={columns} data={churches.data} pagination={churches.pagination} emptyMessage={t("empty")} />;
}
