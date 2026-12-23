"use client";

import { MailIcon, PhoneIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UserAvatar } from "@/components/user-avatar";
import { localeNames } from "@/i18n/config";
import { formatPhone } from "@/lib/phone";
import { PersonBadges } from "./person-badges";
import { EditPersonDialog, type MinistryOption } from "./person-form-dialog";
import { MinistriesTab } from "./person-ministries";
import { PersonConsent } from "./person-consent";
import { AccessTab, PrivacyTab } from "./person-standing";
import { type PersonUnavailabilities, UnavailabilityTab } from "./person-unavailability";
import { type PersonTab, type PersonView, peopleHref } from "./person-view";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words whitespace-pre-line">{children}</dd>
        </div>
    );
}

function DataTab({ person, country }: { person: PersonView; country: string }) {
    const t = useTranslations("People");
    const format = useFormatter();
    // A calendar date: shown as written, whatever the reader's time zone
    const birthDate =
        person.birthDate && format.dateTime(new Date(`${person.birthDate}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" });
    const hasContact = person.phone || person.email;
    // Omitted for a Ministry leader outside their Ministries' people
    const contactsHidden = person.phone === undefined && person.email === undefined;
    return (
        <div className="grid gap-6 sm:grid-cols-2">
            <section className="flex flex-col gap-2">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("contacts")}</h3>
                {contactsHidden ? (
                    <div className="flex flex-col gap-1">
                        <p className="text-muted-foreground">{t("nothing")}</p>
                        <p className="text-xs text-muted-foreground">{t("contactsHidden")}</p>
                    </div>
                ) : hasContact ? (
                    <ul className="flex flex-col gap-1.5">
                        {person.phone && (
                            <li className="flex items-center gap-2">
                                <PhoneIcon className="size-4 text-muted-foreground" aria-hidden />
                                <a href={`tel:${person.phone}`} className="hover:underline">
                                    {formatPhone(person.phone, country)}
                                </a>
                            </li>
                        )}
                        {person.email && (
                            <li className="flex items-center gap-2">
                                <MailIcon className="size-4 text-muted-foreground" aria-hidden />
                                <a href={`mailto:${person.email}`} className="break-all hover:underline">
                                    {person.email}
                                </a>
                            </li>
                        )}
                    </ul>
                ) : (
                    <p className="text-muted-foreground">{t("noContact")}</p>
                )}
                {person.hasLogin && <p className="text-xs text-muted-foreground">{t("loginOwnsIdentity")}</p>}
            </section>
            <section className="flex flex-col gap-2">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("inTheChurch")}</h3>
                <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5">
                    <Fact label={t("churchOffice")}>{person.churchOffice ?? t("nothing")}</Fact>
                    {person.guest && <Fact label={t("guestFrom")}>{person.guestFrom ?? t("nothing")}</Fact>}
                    {person.birthDate !== undefined && <Fact label={t("birthDate")}>{birthDate || t("nothing")}</Fact>}
                    {person.language !== undefined && (
                        <Fact label={t("language")}>{person.language ? localeNames[person.language] : t("churchLanguage")}</Fact>
                    )}
                    <Fact label={t("registeredAt")}>{format.dateTime(new Date(person.createdAt), { dateStyle: "long" })}</Fact>
                    {person.notes !== undefined && <Fact label={t("notes")}>{person.notes ?? t("nothing")}</Fact>}
                </dl>
            </section>
        </div>
    );
}

type PersonDialogProps = {
    /** The Person open (`?person=`); null: closed */
    person: PersonView | null;
    tab: PersonTab;
    /** The open Person is the viewer */
    self: boolean;
    churchId: string;
    churchName: string;
    country: string;
    /** The Person's Unavailabilities; null: the viewer may not see them (no tab) */
    unavailabilities: PersonUnavailabilities | null;
    /** Whether the viewer edits the Person (the Church's administrators) */
    canManage: boolean;
    canRequestConsent: boolean;
    /** Whether the viewer writes notes */
    canWriteNotes: boolean;
    /** Whether the viewer names and removes the Church's administrators */
    canNameAdministrators: boolean;
    /** The Ministries the viewer adds people to and removes them from */
    manageableMinistries: MinistryOption[];
};

/**
 * The Person over the People list, in a centred dialog (the whole screen on a phone) with tabs. The open Person and
 * tab live in the URL, so a link opens them directly; closing goes back to the list as it was.
 */
export function PersonDialog({
    person,
    tab,
    self,
    churchId,
    churchName,
    country,
    unavailabilities,
    canManage,
    canRequestConsent,
    canWriteNotes,
    canNameAdministrators,
    manageableMinistries,
}: PersonDialogProps) {
    const t = useTranslations("People");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    // Privacy: who deactivates; Access: who reads whether there is a login (a login's standing, or the Invitation)
    const tabs = {
        data: true,
        ministries: true,
        unavailability: unavailabilities !== null,
        privacy: person?.consent !== undefined,
        access: person?.hasLogin !== undefined,
    } satisfies Record<PersonTab, boolean>;
    // A tab the viewer may not see is absent: its link opens the Data tab
    const shown = tabs[tab] ? tab : "data";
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
                                    <EditPersonDialog churchId={churchId} country={country} canWriteNotes={canWriteNotes} person={person} />
                                )}
                            </div>
                        </DialogHeader>
                        <Tabs
                            value={shown}
                            onValueChange={(value) =>
                                router.replace(peopleHref(pathname, searchParams, { tab: String(value) }), { scroll: false })
                            }>
                            <TabsList aria-label={t("personTabs", { name: person.name })}>
                                <TabsTrigger value="data">{t("tabData")}</TabsTrigger>
                                <TabsTrigger value="ministries">{t("tabMinistries")}</TabsTrigger>
                                {unavailabilities && <TabsTrigger value="unavailability">{t("tabUnavailability")}</TabsTrigger>}
                                {tabs.privacy && <TabsTrigger value="privacy">{t("tabPrivacy")}</TabsTrigger>}
                                {tabs.access && <TabsTrigger value="access">{t("tabAccess")}</TabsTrigger>}
                            </TabsList>
                            <TabsContent value="data" className="pt-4">
                                <DataTab person={person} country={country} />
                            </TabsContent>
                            <TabsContent value="ministries" className="pt-4">
                                <MinistriesTab churchId={churchId} person={person} manageable={manageableMinistries} />
                            </TabsContent>
                            {unavailabilities && (
                                <TabsContent value="unavailability" className="pt-4">
                                    <UnavailabilityTab
                                        churchId={churchId}
                                        churchName={churchName}
                                        person={person}
                                        unavailabilities={unavailabilities}
                                    />
                                </TabsContent>
                            )}
                            {tabs.privacy && (
                                <TabsContent value="privacy" className="pt-4">
                                    {canManage ? (
                                        <PrivacyTab churchId={churchId} person={person} />
                                    ) : (
                                        <PersonConsent churchId={churchId} person={person} canRequest={canRequestConsent} />
                                    )}
                                </TabsContent>
                            )}
                            {tabs.access && (
                                <TabsContent value="access" className="pt-4">
                                    <AccessTab
                                        churchId={churchId}
                                        person={person}
                                        self={self}
                                        canNameAdministrators={canNameAdministrators}
                                        canInvite={canManage}
                                    />
                                </TabsContent>
                            )}
                        </Tabs>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
