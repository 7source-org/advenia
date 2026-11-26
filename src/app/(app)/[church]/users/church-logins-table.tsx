"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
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
import type { ChurchLogin, UpdateChurchLoginInput } from "@/features/churches/schemas";
import type { Paginated } from "@/lib/api/pagination";
import { updateChurchLoginAction } from "./actions";

/** Serializable row: the Link's version travels as an ISO string (it goes back to the server in actions) */
type LoginRow = Omit<ChurchLogin, "updatedAt"> & { updatedAt: string };

type Column = "name" | "email" | "role" | "status" | "actions";

function Header({ column }: { column: Column }) {
    const t = useTranslations("ChurchLogins");
    return t(column);
}

type Permissions = { canNameAdministrators: boolean; canAdminister: boolean };

function LoginActions({ churchId, login, canNameAdministrators, canAdminister }: { churchId: string; login: LoginRow } & Permissions) {
    const t = useTranslations("ChurchLogins");
    const [pending, startTransition] = useTransition();
    const confirmDeactivate = useConfirmDialog();

    const update = (input: UpdateChurchLoginInput) =>
        startTransition(async () => {
            const result = await updateChurchLoginAction(churchId, login.id, input, login.updatedAt);
            if (result.ok) toast.success(t("updated"));
            else toast.error(result.error);
        });

    const canChangeRole = canNameAdministrators && login.active;
    if (!canChangeRole && !canAdminister) return null;

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t("actionsFor", { name: login.name })} />}>
                    <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    {canChangeRole && (
                        <DropdownMenuItem onClick={() => update({ churchAdministrator: !login.churchAdministrator })}>
                            {login.churchAdministrator ? t("removeAdministrator") : t("nameAdministrator")}
                        </DropdownMenuItem>
                    )}
                    {canChangeRole && canAdminister && <DropdownMenuSeparator />}
                    {canAdminister &&
                        (login.active ? (
                            <DropdownMenuItem variant="destructive" onClick={confirmDeactivate.show}>
                                {t("deactivate")}
                            </DropdownMenuItem>
                        ) : (
                            <DropdownMenuItem onClick={() => update({ active: true })}>{t("reactivate")}</DropdownMenuItem>
                        ))}
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={confirmDeactivate.open}
                onOpenChange={confirmDeactivate.onOpenChange}
                title={t("deactivateTitle", { name: login.name })}
                description={t("deactivateDescription")}
                confirmLabel={t("deactivate")}
                destructive
                onConfirm={() => update({ active: false })}
            />
        </>
    );
}

type ChurchLoginsTableProps = {
    churchId: string;
    data: LoginRow[];
    pagination: Paginated<LoginRow>["pagination"];
    /** Current `sort` of the list query */
    sort: string;
    currentUserId: string;
} & Permissions;

export function ChurchLoginsTable({ churchId, data, pagination, sort, currentUserId, ...permissions }: ChurchLoginsTableProps) {
    const t = useTranslations("ChurchLogins");
    const showActions = permissions.canNameAdministrators || permissions.canAdminister;

    // Built per render because the actions column depends on props (who is viewing, permissions)
    const columns: DataTableColumn<LoginRow>[] = [
        {
            accessorKey: "name",
            header: () => <Header column="name" />,
            cell: ({ row }) => (
                <div className="flex items-center gap-2">
                    <UserAvatar user={row.original} className="size-7" />
                    {row.original.id === currentUserId ? t("nameYou", { name: row.original.name }) : row.original.name}
                </div>
            ),
        },
        { accessorKey: "email", header: () => <Header column="email" /> },
        {
            accessorKey: "churchAdministrator",
            header: () => <Header column="role" />,
            cell: ({ row }) =>
                row.original.churchAdministrator ? <Badge>{t("administrator")}</Badge> : <Badge variant="secondary">{t("noRole")}</Badge>,
        },
        {
            accessorKey: "active",
            header: () => <Header column="status" />,
            cell: ({ row }) => (
                <Badge variant={row.original.active ? "outline" : "destructive"}>{row.original.active ? t("active") : t("inactive")}</Badge>
            ),
        },
        ...(showActions
            ? [
                  {
                      id: "actions",
                      header: () => <Header column="actions" />,
                      cell: ({ row }) => <LoginActions churchId={churchId} login={row.original} {...permissions} />,
                  } satisfies DataTableColumn<LoginRow>,
              ]
            : []),
    ];

    return (
        <DataTable
            columns={columns}
            data={data}
            serverPagination={pagination}
            serverSort={{ value: sort, fields: ["name", "email"] }}
            emptyMessage={t("noResults")}
        />
    );
}
