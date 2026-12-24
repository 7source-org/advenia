"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { AddressDataTable, type DataTableColumn } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UserAvatar } from "@/components/user-avatar";
import { useServerAction } from "@/hooks/use-server-action";
import type { Paginated } from "@/lib/api/pagination";
import { updateUserAction } from "./actions";
import type { UserRow } from "./user-row";

type UsersTableProps = {
    data: UserRow[];
    pagination: Paginated<UserRow>["pagination"];
    currentUserId: string;
    /** Current `sort` of the list query */
    sort: string;
    canManage: boolean;
};

type Column = "name" | "email" | "role" | "status" | "createdAt" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("Users");
    return t(column);
}

function DateTime({ value }: { value: Date }) {
    const format = useFormatter();
    return format.dateTime(value, { dateStyle: "short", timeStyle: "short" });
}

function RoleBadge({ role }: { role: UserRow["role"] }) {
    const t = useTranslations("Users");
    return <Badge variant={role === "admin" ? "default" : "secondary"}>{role === "admin" ? t("roleAdmin") : t("roleUser")}</Badge>;
}

function StatusBadge({ active }: { active: boolean }) {
    const t = useTranslations("Users");
    return <Badge variant={active ? "outline" : "destructive"}>{active ? t("active") : t("inactive")}</Badge>;
}

function UserActions({ user }: { user: UserRow }) {
    const t = useTranslations("Users");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();
    const confirmDeactivate = useConfirmDialog();

    const change = async (input: { role?: UserRow["role"]; active?: boolean }) => {
        const result = await call(updateUserAction, user.id, input, user.updatedAt);
        if (result.ok) toast.success(t("updated"));
        return result;
    };
    const update = (input: Parameters<typeof change>[0]) =>
        startTransition(async () => {
            const result = await change(input);
            if (!result.ok) toastFailure(result);
        });

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t("actionsFor", { name: user.name })} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => update({ role: user.role === "admin" ? "user" : "admin" })}>
                        {user.role === "admin" ? t("makeUser") : t("makeAdmin")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {user.active ? (
                        <DropdownMenuItem variant="destructive" onClick={confirmDeactivate.show}>
                            {t("deactivate")}
                        </DropdownMenuItem>
                    ) : (
                        <DropdownMenuItem onClick={() => update({ active: true })}>{t("reactivate")}</DropdownMenuItem>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={confirmDeactivate.open}
                onOpenChange={confirmDeactivate.onOpenChange}
                title={t("deactivateTitle", { name: user.name })}
                description={t("deactivateDescription")}
                confirmLabel={t("deactivate")}
                destructive
                onConfirm={() => change({ active: false })}
            />
        </>
    );
}

function NameCell({ user, isCurrent }: { user: UserRow; isCurrent: boolean }) {
    const t = useTranslations("Users");
    return (
        <div className="flex items-center gap-2">
            <UserAvatar user={user} className="size-7" />
            {isCurrent ? `${user.name} ${t("you")}` : user.name}
        </div>
    );
}

const columnsFor = (currentUserId: string, canManage: boolean): DataTableColumn<UserRow>[] => [
    {
        accessorKey: "name",
        header: () => <Header column="name" />,
        cell: ({ row }) => <NameCell user={row.original} isCurrent={row.original.id === currentUserId} />,
    },
    { accessorKey: "email", header: () => <Header column="email" /> },
    { accessorKey: "role", header: () => <Header column="role" />, cell: ({ row }) => <RoleBadge role={row.original.role} /> },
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
    ...(canManage
        ? [
              {
                  id: "actions",
                  header: () => <Header column="actions" />,
                  cell: ({ row }) => (row.original.id === currentUserId ? null : <UserActions user={row.original} />),
              } satisfies DataTableColumn<UserRow>,
          ]
        : []),
];

export function UsersTable({ data, pagination, currentUserId, canManage, sort }: UsersTableProps) {
    const columns = useMemo(() => columnsFor(currentUserId, canManage), [currentUserId, canManage]);
    return (
        <AddressDataTable
            columns={columns}
            data={data}
            pagination={pagination}
            sort={{ value: sort, fields: ["name", "email", "role", "createdAt"] }}
        />
    );
}
