"use client";

import { MailIcon, PhoneIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { preloadOnApproach } from "@/components/on-demand";
import type { Pagination } from "@/components/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/user-avatar";
import type { MinistryPersonPosition } from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { removeMinistryPersonAction } from "../actions";
import type { ServingRow } from "./ministry-page-rows";
import { PagedPeople } from "./paged-people";
import { type EditedPerson, PersonPositionsDialog, loadPersonPositionsForm } from "./person-positions-dialog";

type ServingListProps = {
    churchId: string;
    ministryId: string;
    ministryName: string;
    titleId: string;
    rows: ServingRow[];
    pagination: Pagination;
    emptyMessage: string;
    canManage: boolean;
    /** What a person may be limited to */
    positions: MinistryPersonPosition[];
};

/** A page of who serves in the Ministry, with one dialog of each kind for the whole list. */
export function ServingList({
    churchId,
    ministryId,
    ministryName,
    titleId,
    rows,
    pagination,
    emptyMessage,
    canManage,
    positions,
}: ServingListProps) {
    const t = useTranslations("Ministries");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    // Both are kept as they were at the click: the page may change or lose the row while the dialog is open or closing
    const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
    const [edited, setEdited] = useState<EditedPerson | null>(null);
    const [editing, setEditing] = useState(false);

    /** As the page has them now, for "Load the current version"; the dialog keeps them as they were when it opened */
    const now = rows.find(({ id }) => id === edited?.id);

    async function remove({ id, name }: { id: string; name: string }) {
        const result = await call(removeMinistryPersonAction, churchId, ministryId, id);
        if (result.ok) toast.success(t("personRemoved", { name, ministry: ministryName }));
        return result;
    }

    return (
        <>
            <PagedPeople titleId={titleId} rows={rows} pagination={pagination} pageParam="peoplePage" emptyMessage={emptyMessage}>
                {(person) => {
                    const { version } = person;
                    return (
                        <>
                            <UserAvatar user={{ name: person.name, image: person.photo }} />
                            <PersonSummary person={person} />
                            {canManage && (
                                <div className="flex flex-wrap items-center gap-2">
                                    {version && (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            aria-haspopup="dialog"
                                            aria-label={t("editPersonPositionsFor", { name: person.name })}
                                            {...preloadOnApproach(loadPersonPositionsForm)}
                                            onClick={() => {
                                                setEdited({ ...person, version });
                                                setEditing(true);
                                            }}>
                                            {t("editPersonPositions")}
                                        </Button>
                                    )}
                                    {!person.self && (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            aria-haspopup="dialog"
                                            aria-label={t("removePersonFor", { name: person.name })}
                                            onClick={() => {
                                                setRemoving(person);
                                                confirm.show();
                                            }}>
                                            {t("removePerson")}
                                        </Button>
                                    )}
                                </div>
                            )}
                        </>
                    );
                }}
            </PagedPeople>
            {edited && (
                <PersonPositionsDialog
                    open={editing}
                    onOpenChange={setEditing}
                    churchId={churchId}
                    ministryId={ministryId}
                    ministryName={ministryName}
                    person={now?.version ? { ...now, version: now.version } : edited}
                    positions={positions}
                />
            )}
            {removing && (
                <ConfirmDialog
                    open={confirm.open}
                    onOpenChange={confirm.onOpenChange}
                    title={t("removePersonTitle", { name: removing.name, ministry: ministryName })}
                    description={t("removePersonDescription")}
                    confirmLabel={t("removePersonConfirm")}
                    destructive
                    onConfirm={() => remove(removing)}
                />
            )}
        </>
    );
}

/** Their name and marks, the contacts the viewer sees and the Positions they are limited to. */
function PersonSummary({ person }: { person: ServingRow }) {
    const t = useTranslations("Ministries");
    const tPeople = useTranslations("People");
    return (
        <span className="flex min-w-0 flex-1 flex-col">
            <span className="break-words">
                {person.name}
                {person.self && <span className="ml-1 text-muted-foreground">{t("you")}</span>}
                {person.minor && (
                    <Badge variant="secondary" className="ml-2">
                        {tPeople("minor")}
                    </Badge>
                )}
                {!person.active && (
                    <Badge variant="destructive" className="ml-2">
                        {t("inactive")}
                    </Badge>
                )}
            </span>
            {(person.phone || person.email) && (
                <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                    {person.phone && (
                        <a href={`tel:${person.phone.number}`} className="inline-flex items-center gap-1 hover:underline">
                            <PhoneIcon className="size-3.5" aria-hidden /> {person.phone.label}
                        </a>
                    )}
                    {person.email && (
                        <a href={`mailto:${person.email}`} className="inline-flex items-center gap-1 break-all hover:underline">
                            <MailIcon className="size-3.5" aria-hidden /> {person.email}
                        </a>
                    )}
                </span>
            )}
            {(person.positions.length > 0 || person.withoutPosition) && (
                <span className="mt-1 flex flex-wrap gap-1">
                    {person.positions.map((position) => (
                        <Badge key={position.id} variant="outline" className="text-muted-foreground">
                            {position.name}
                        </Badge>
                    ))}
                    {person.withoutPosition && <Badge variant="destructive">{t("personNoActivePositions")}</Badge>}
                </span>
            )}
        </span>
    );
}
