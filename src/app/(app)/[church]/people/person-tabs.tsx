"use client";

import { MailIcon, PhoneIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { localeNames } from "@/i18n/config";
import { formatPhone } from "@/lib/phone";
import { LoginAccess } from "./login-access";
import { PersonConsent } from "./person-consent";
import { InvitationAccess } from "./person-invitation";
import { MinistriesTab } from "./person-ministries";
import { UnavailabilityTab } from "./person-unavailability";
import type { PersonTab, PersonTabContents, PersonView } from "./person-view";
import { PrivacyTab } from "./privacy-tab";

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
    const birthDate = person.birthDate && format.dateTime(new Date(`${person.birthDate}T00:00:00Z`), "text", { timeZone: "UTC" });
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
                    <Fact label={t("registeredAt")}>{format.dateTime(new Date(person.createdAt), "text")}</Fact>
                    {person.notes !== undefined && <Fact label={t("notes")}>{person.notes ?? t("nothing")}</Fact>}
                </dl>
            </section>
        </div>
    );
}

type PersonTabsProps = {
    person: PersonView;
    /** The tab of the address */
    tab: PersonTab;
    /** The other tabs, as the page composed them */
    tabs: PersonTabContents;
    churchId: string;
    country: string;
    onTabChange: (tab: string) => void;
};

/** The tabs of the open Person, loaded when there is one (`loadPersonTabs`). */
export function PersonTabs({ person, tab, tabs, churchId, country, onTabChange }: PersonTabsProps) {
    const t = useTranslations("People");
    const list = useRef<HTMLDivElement>(null);
    const { ministries, unavailability, privacy, access } = tabs;
    // A tab the viewer may not see is absent: its link opens the Data tab
    const shown = tab === "data" || tabs[tab] ? tab : "data";

    // On a phone the tabs scroll: the one a link opened, or half in sight when tapped, comes into view
    useEffect(() => {
        list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [shown]);

    return (
        <Tabs value={shown} onValueChange={(value) => onTabChange(String(value))}>
            <TabsList ref={list} aria-label={t("personTabs", { name: person.name })}>
                <TabsTrigger value="data">{t("tabData")}</TabsTrigger>
                <TabsTrigger value="ministries">{t("tabMinistries")}</TabsTrigger>
                {unavailability && <TabsTrigger value="unavailability">{t("tabUnavailability")}</TabsTrigger>}
                {privacy && <TabsTrigger value="privacy">{t("tabPrivacy")}</TabsTrigger>}
                {access && <TabsTrigger value="access">{t("tabAccess")}</TabsTrigger>}
            </TabsList>
            <TabsContent value="data" className="pt-4">
                <DataTab person={person} country={country} />
            </TabsContent>
            <TabsContent value="ministries" className="pt-4">
                <MinistriesTab churchId={churchId} person={person} manageable={ministries.manageable} />
            </TabsContent>
            {unavailability && (
                <TabsContent value="unavailability" className="pt-4">
                    <UnavailabilityTab
                        churchId={churchId}
                        churchName={unavailability.churchName}
                        person={person}
                        unavailabilities={unavailability}
                    />
                </TabsContent>
            )}
            {privacy && (
                <TabsContent value="privacy" className="pt-4">
                    {privacy.view === "manage" ? (
                        <PrivacyTab churchId={churchId} person={person} authorization={privacy.authorization} />
                    ) : (
                        <PersonConsent churchId={churchId} person={person} canRequest={privacy.canRequest} />
                    )}
                </TabsContent>
            )}
            {access && (
                <TabsContent value="access" className="pt-4">
                    {access.view === "login" ? (
                        <LoginAccess
                            churchId={churchId}
                            person={person}
                            self={access.self}
                            canNameAdministrators={access.canNameAdministrators}
                        />
                    ) : (
                        <InvitationAccess churchId={churchId} person={person} canInvite={access.canInvite} />
                    )}
                </TabsContent>
            )}
        </Tabs>
    );
}
