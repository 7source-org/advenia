import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { FilterChips } from "@/components/filter-chips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { PERSON_FILTERS, type Person, listPersonsQuery } from "@/features/persons/schemas";
import { countUnsentInvitations } from "@/features/persons/unsent-invitations";
import { countPersons, getPerson, listPersons } from "@/features/persons/service";
import { listMinistriesQuery } from "@/features/ministries/schemas";
import { listMinistries } from "@/features/ministries/service";
import { listChurchUnavailabilities, mayRecordUnavailability } from "@/features/unavailability/service";
import { MAX_PAGE_SIZE } from "@/lib/api/pagination";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import type { ChurchContext } from "@/features/churches/service";
import { InviteUnsent } from "./invite-unsent";
import { MinistryFilter } from "./ministry-filter";
import { PeopleTable } from "./people-table";
import { PersonDialog } from "./person-dialog";
import type { PersonUnavailabilities } from "./person-unavailability";
import { PERSON_TABS, type PersonTab, peopleHref, toPersonView } from "./person-view";
import { RegisterPersonDialog } from "./person-form-dialog";

type PeoplePageProps = {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("People");
    return { title: t("metaTitle") };
}

const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The Person of `?person=`: an unknown one (or another Church's) just leaves the dialog closed. */
async function openPerson(context: ChurchContext, personId: string | undefined): Promise<Person | null> {
    if (!personId) return null;
    try {
        return await getPerson(context, personId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
    }
}

/** The open Person's Unavailabilities and whether the viewer records them; null when the viewer may not see them. */
async function openUnavailabilities(context: ChurchContext, person: Person | null): Promise<PersonUnavailabilities | null> {
    if (!person || !can(context, "church:unavailability")) return null;
    try {
        const [list, canRecord] = await Promise.all([
            // Past ones are erased daily and a person has a handful: the first page is all of them
            listChurchUnavailabilities(context, person.id, { page: 1, pageSize: MAX_PAGE_SIZE }),
            mayRecordUnavailability(context, person.id),
        ]);
        return { items: list.data, canRecord };
    } catch (error) {
        // A Ministry leader outside the person's Ministries and Schedules
        if (error instanceof ApiError && error.status === 403) return null;
        throw error;
    }
}

/**
 * The Church's people, with or without a login, in one table: its administrators register them; its Ministry leaders
 * see everyone by name and the contacts of their Ministries' people, and register newcomers into them; the Instance
 * administrator reads them. Filters, search and the open Person (`?person=&tab=`) live in the URL, mirroring the
 * query of `GET /api/v1/churches/{id}/persons`.
 */
export default async function PeoplePage({ params, searchParams }: PeoplePageProps) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:people")) notFound();

    const t = await getTranslations("People");
    const raw = await searchParams;
    // Invalid params fall back to the defaults (the active people, page 1)
    const query = listPersonsQuery.catch(listPersonsQuery.parse({})).parse(raw);
    const tab: PersonTab = PERSON_TABS.find((value) => value === single(raw.tab)) ?? "data";
    const [persons, counts, person, ministryPage, unsent] = await Promise.all([
        listPersons(context, query),
        countPersons(context, { search: query.search, ministryId: query.ministryId }),
        openPerson(context, single(raw.person)),
        listMinistries(context, listMinistriesQuery.parse({ pageSize: MAX_PAGE_SIZE })),
        can(context, "church:manage-people") ? countUnsentInvitations(context) : { count: 0 },
    ]);
    const unavailabilities = await openUnavailabilities(context, person);
    const ministries = ministryPage.data.map(({ id, name, color }) => ({ id, name, color }));
    // Where the viewer adds people and registers them: the Ministries they may manage who serves in
    const manageableMinistries = ministryPage.data
        .filter(({ canManagePeople }) => canManagePeople)
        .map(({ id, name, color }) => ({ id, name, color }));
    // Registering from the list filtered by one of them starts in that Ministry
    const openedFrom = manageableMinistries.find(({ id }) => id === query.ministryId);

    const { church } = context;
    // Everyone's contacts and standing (administrators, the Instance administrator); a Ministry leader sees fewer
    const seesDetails = can(context, "church:people-details");
    const path = `/${church.slug}/people`;
    const listParams = new URLSearchParams({
        ...(query.search && { search: query.search }),
        ...(query.ministryId && { ministryId: query.ministryId }),
        ...(query.sort !== "name:asc" && { sort: query.sort }),
    });
    // Only the filters the viewer may use: the counts leave out the others ("Login invitation" for a Ministry leader)
    const chips = PERSON_FILTERS.filter((filter) => counts[filter] !== undefined).map((filter) => ({
        key: filter,
        label: t(`filter.${filter}`),
        count: counts[filter],
        href: peopleHref(path, listParams, { filter: filter === "active" ? null : filter }),
    }));

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="max-w-prose text-muted-foreground">
                        {t(seesDetails ? "description" : "descriptionLeader", { name: church.name })}
                    </p>
                </div>
                {can(context, "church:register-people") && (
                    <RegisterPersonDialog
                        churchId={church.id}
                        country={church.country}
                        canWriteNotes={can(context, "church:people-notes")}
                        canManage={can(context, "church:manage-people")}
                        ministries={manageableMinistries}
                        defaultMinistryIds={openedFrom ? [openedFrom.id] : []}
                    />
                )}
            </div>
            {unsent.count > 0 && <InviteUnsent churchId={church.id} count={unsent.count} />}
            <div className="flex flex-col gap-3">
                <form role="search" className="flex max-w-md gap-2">
                    {query.filter !== "active" && <input type="hidden" name="filter" value={query.filter} />}
                    {query.ministryId && <input type="hidden" name="ministryId" value={query.ministryId} />}
                    {query.sort !== "name:asc" && <input type="hidden" name="sort" value={query.sort} />}
                    <Input
                        name="search"
                        type="search"
                        defaultValue={query.search}
                        placeholder={t("searchPlaceholder")}
                        aria-label={t("search")}
                    />
                    <Button type="submit" variant="outline">
                        {t("searchSubmit")}
                    </Button>
                </form>
                <div className="flex flex-wrap items-center gap-3">
                    <FilterChips chips={chips} selected={query.filter} label={t("filters")} />
                    {ministries.length > 0 && <MinistryFilter ministries={ministries} selected={query.ministryId} />}
                </div>
            </div>
            <PeopleTable
                data={persons.data.map(toPersonView)}
                pagination={persons.pagination}
                sort={query.sort}
                country={church.country}
                emptyMessage={query.search ? t("noResultsSearch") : t("noResults")}
            />
            <PersonDialog
                person={person && toPersonView(person)}
                tab={tab}
                self={person !== null && person.id === context.link?.personId}
                churchId={church.id}
                churchName={church.name}
                country={church.country}
                unavailabilities={unavailabilities}
                canManage={can(context, "church:manage-people")}
                canRequestConsent={can(context, "church:register-people")}
                canWriteNotes={can(context, "church:people-notes")}
                // The Instance administrator's view stays read-only: they act on a Church by naming themselves first
                canNameAdministrators={can(context, "church:manage-people") && can(context, "church:administrators")}
                manageableMinistries={manageableMinistries}
            />
            <WelcomePhrase subject="people" />
        </>
    );
}
