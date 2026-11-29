"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { UserAvatar } from "@/components/user-avatar";
import type { Paginated } from "@/lib/api/pagination";
import { formatPhone } from "@/lib/phone";
import { PersonBadges } from "./person-badges";
import { PersonMinistryChips } from "./person-ministries";
import { type PersonView, peopleHref } from "./person-view";

type Column = "columnName" | "columnMinistries" | "columnContact" | "columnStatus";

function Header({ column }: { column: Column }) {
    const t = useTranslations("People");
    return t(column);
}

function NameCell({ person }: { person: PersonView }) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    return (
        <Link
            href={peopleHref(pathname, searchParams, { person: person.id, tab: "data" })}
            scroll={false}
            className="flex items-center gap-2 rounded-md outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            <UserAvatar user={{ name: person.name, image: person.photo }} className="size-8" />
            <span className="flex flex-col">
                <span className="font-medium">{person.name}</span>
                {person.churchOffice && <span className="text-xs text-muted-foreground">{person.churchOffice}</span>}
            </span>
        </Link>
    );
}

/** One contact: the phone, else the e-mail. */
function ContactCell({ person, country }: { person: PersonView; country: string }) {
    const t = useTranslations("People");
    const contact = person.phone ? formatPhone(person.phone, country) : person.email;
    return <span className="text-muted-foreground">{contact ?? t("nothing")}</span>;
}

type PeopleTableProps = {
    data: PersonView[];
    pagination: Paginated<PersonView>["pagination"];
    sort: string;
    /** The Church's country: its phones read national */
    country: string;
    emptyMessage: string;
};

export function PeopleTable({ data, pagination, sort, country, emptyMessage }: PeopleTableProps) {
    const columns: DataTableColumn<PersonView>[] = [
        { accessorKey: "name", header: () => <Header column="columnName" />, cell: ({ row }) => <NameCell person={row.original} /> },
        {
            id: "ministries",
            header: () => <Header column="columnMinistries" />,
            cell: ({ row }) => <PersonMinistryChips person={row.original} />,
        },
        {
            id: "contact",
            header: () => <Header column="columnContact" />,
            cell: ({ row }) => <ContactCell person={row.original} country={country} />,
        },
        { id: "status", header: () => <Header column="columnStatus" />, cell: ({ row }) => <PersonBadges person={row.original} /> },
    ];
    return (
        <DataTable
            columns={columns}
            data={data}
            serverPagination={pagination}
            serverSort={{ value: sort, fields: ["name"] }}
            emptyMessage={emptyMessage}
        />
    );
}
