"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { OnDemand } from "@/components/on-demand";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-avatar";
import { PersonBadges } from "./person-badges";
import { loadPersonTabs } from "./load-person-tabs";
import { EditPersonDialog } from "./person-form-dialog";
import type { OpenPerson } from "./person-view";
import { usePersonAddress } from "./use-person-address";

/** The open Person's tabs while their code arrives. */
function TabsSkeleton() {
    const t = useTranslations("Common");
    return (
        <div className="grid gap-4">
            <p role="status" className="sr-only">
                {t("loading")}
            </p>
            <Skeleton className="h-8 w-full max-w-md" />
            <Skeleton className="h-28 w-full" />
        </div>
    );
}

type PersonDialogProps = {
    /** The Person the page read; null: the address names none */
    opened: OpenPerson | null;
    churchId: string;
    country: string;
};

/**
 * The Person over the People list, in a centred dialog (the whole screen on a phone) with tabs. The open Person and tab
 * live in the address, so a link opens them directly, and it is read here and not in the page: closing and changing tab
 * do not wait for the server.
 */
export function PersonDialog({ opened, churchId, country }: PersonDialogProps) {
    const t = useTranslations("People");
    const pathname = usePathname();
    const { personId, tab, showTab, close } = usePersonAddress();
    const open = opened !== null && opened.id === personId;
    // What was open, still drawn while the dialog fades out: by then the address, and perhaps the page, name nobody
    const [last, setLast] = useState({ opened, tab });
    if (open && (last.opened !== opened || last.tab !== tab)) setLast({ opened, tab });
    const shown = open ? { opened, tab } : last;
    const record = shown.opened?.record;

    return (
        <Dialog open={open} onOpenChange={(next) => !next && close()}>
            <DialogContent className="max-sm:h-dvh max-sm:max-w-none max-sm:content-start max-sm:rounded-none max-sm:ring-0 sm:max-h-[85vh] sm:max-w-3xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
                {record ? (
                    <>
                        <DialogHeader>
                            <div className="flex flex-wrap items-center gap-4 pr-8">
                                <UserAvatar user={{ name: record.person.name, image: record.person.photo }} className="size-14 text-lg" />
                                <div className="flex min-w-40 flex-1 flex-col gap-1.5 break-words">
                                    <DialogTitle className="text-xl leading-tight">{record.person.name}</DialogTitle>
                                    <DialogDescription>
                                        {record.person.churchOffice ?? (record.person.guest ? t("badgeGuest") : t("ofTheChurch"))}
                                    </DialogDescription>
                                    <PersonBadges person={record.person} />
                                </div>
                                {record.edit && (
                                    <EditPersonDialog
                                        churchId={churchId}
                                        country={country}
                                        peoplePath={pathname}
                                        canWriteNotes={record.edit.canWriteNotes}
                                        person={record.person}
                                    />
                                )}
                            </div>
                        </DialogHeader>
                        <OnDemand key={record.person.id} load={loadPersonTabs} fallback={<TabsSkeleton />}>
                            {({ PersonTabs }) => (
                                <PersonTabs
                                    person={record.person}
                                    tab={shown.tab}
                                    tabs={record.tabs}
                                    churchId={churchId}
                                    country={country}
                                    onTabChange={showTab}
                                />
                            )}
                        </OnDemand>
                    </>
                ) : (
                    // Never which: a Person of another Church, one removed or no one at all
                    <DialogTitle className="px-8 py-12 text-center leading-normal text-balance">{t("personUnavailable")}</DialogTitle>
                )}
            </DialogContent>
        </Dialog>
    );
}
