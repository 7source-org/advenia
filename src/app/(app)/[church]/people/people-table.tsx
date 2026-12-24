"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { LinkPendingIcon, NavigationLink } from "@/components/layout/link-pending";
import { preloadOnApproach } from "@/components/on-demand";
import { UserAvatar } from "@/components/user-avatar";
import type { Paginated } from "@/lib/api/pagination";
import { loadPersonTabs } from "./load-person-tabs";
import { PersonBadges } from "./person-badges";
import { PersonMinistryChips } from "./person-ministries";
import { type PersonRow, peopleHref } from "./person-view";

type Column = "columnName" | "columnMinistries" | "columnContact" | "columnStatus";

function Header({ column }: { column: Column }) {
    const t = useTranslations("People");
    return t(column);
}

/** A row, with the address that opens its Person over the list as it is */
type Row = PersonRow & { href: string };

function NameCell({ person }: { person: Row }) {
    return (
        <NavigationLink
            href={person.href}
            {...preloadOnApproach(loadPersonTabs)}
            prefetch={false}
            scroll={false}
            // As wide as the name up to a limit, where it wraps: one of 100 letters leaves room for the other columns
            className="flex w-max max-w-48 items-center gap-2 rounded-md outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 sm:max-w-80">
            <span className="grid size-8 shrink-0 place-items-center">
                <LinkPendingIcon>
                    <UserAvatar user={{ name: person.name, image: person.photo }} className="size-8" />
                </LinkPendingIcon>
            </span>
            <span className="flex min-w-0 flex-col break-words whitespace-normal">
                <span className="font-medium">{person.name}</span>
                {person.churchOffice && <span className="text-xs text-muted-foreground">{person.churchOffice}</span>}
            </span>
        </NavigationLink>
    );
}

function ContactCell({ person }: { person: PersonRow }) {
    const t = useTranslations("People");
    return <span className="text-muted-foreground">{person.contact ?? t("nothing")}</span>;
}

const columns: DataTableColumn<Row>[] = [
    { accessorKey: "name", header: () => <Header column="columnName" />, cell: ({ row }) => <NameCell person={row.original} /> },
    {
        id: "ministries",
        header: () => <Header column="columnMinistries" />,
        cell: ({ row }) => <PersonMinistryChips person={row.original} />,
    },
    {
        id: "contact",
        header: () => <Header column="columnContact" />,
        cell: ({ row }) => <ContactCell person={row.original} />,
    },
    { id: "status", header: () => <Header column="columnStatus" />, cell: ({ row }) => <PersonBadges person={row.original} /> },
];

type PeopleTableProps = {
    data: PersonRow[];
    pagination: Paginated<PersonRow>["pagination"];
    sort: string;
    emptyMessage: string;
};

export function PeopleTable({ data, pagination, sort, emptyMessage }: PeopleTableProps) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    // The list's own address: opening a Person, their tabs and closing change only the rest, and draw no row again
    const list = peopleHref("", searchParams, { person: null, tab: null });
    // In the data, not in the columns: new columns would lose the focus
    const rows = useMemo(
        () =>
            data.map((person): Row => ({
                ...person,
                href: peopleHref(pathname, new URLSearchParams(list), { person: person.id, tab: "data" }),
            })),
        [data, pathname, list],
    );
    return (
        <AddressDataTable
            columns={columns}
            data={rows}
            pagination={pagination}
            sort={{ value: sort, fields: ["name"] }}
            emptyMessage={emptyMessage}
        />
    );
}
