"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { OnDemand } from "@/components/on-demand";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-avatar";
import { PersonBadges } from "./person-badges";
import { loadPersonTabs } from "./load-person-tabs";
import { EditPersonDialog } from "./person-form-dialog";
import type { PersonTabsProps } from "./person-tabs";
import { type PersonView, peopleHref } from "./person-view";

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

type PersonDialogProps = Omit<PersonTabsProps, "person"> & {
    /** The Person open (`?person=`); null: closed */
    person: PersonView | null;
    /** Whether the viewer writes notes */
    canWriteNotes: boolean;
};

/**
 * The Person over the People list, in a centred dialog (the whole screen on a phone) with tabs. The open Person and
 * tab live in the URL, so a link opens them directly; closing goes back to the list as it was.
 */
export function PersonDialog({ person, canWriteNotes, ...tabs }: PersonDialogProps) {
    const { churchId, country, canManage } = tabs;
    const t = useTranslations("People");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const close = () => router.push(peopleHref(pathname, searchParams, { person: null, tab: null }), { scroll: false });

    return (
        <Dialog open={person !== null} onOpenChange={(open) => !open && close()}>
            <DialogContent className="max-sm:h-dvh max-sm:max-w-none max-sm:content-start max-sm:rounded-none max-sm:ring-0 sm:max-h-[85vh] sm:max-w-3xl overflow-y-auto">
                {person && (
                    <>
                        <DialogHeader>
                            <div className="flex flex-wrap items-center gap-4 pr-8">
                                <UserAvatar user={{ name: person.name, image: person.photo }} className="size-14 text-lg" />
                                <div className="flex flex-1 flex-col gap-1.5">
                                    <DialogTitle className="text-xl">{person.name}</DialogTitle>
                                    <DialogDescription>
                                        {person.churchOffice ?? (person.guest ? t("badgeGuest") : t("ofTheChurch"))}
                                    </DialogDescription>
                                    <PersonBadges person={person} />
                                </div>
                                {canManage && (
                                    <EditPersonDialog
                                        churchId={churchId}
                                        country={country}
                                        peoplePath={pathname}
                                        canWriteNotes={canWriteNotes}
                                        person={person}
                                    />
                                )}
                            </div>
                        </DialogHeader>
                        <OnDemand load={loadPersonTabs} fallback={<TabsSkeleton />}>
                            {({ PersonTabs }) => <PersonTabs {...tabs} person={person} />}
                        </OnDemand>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
