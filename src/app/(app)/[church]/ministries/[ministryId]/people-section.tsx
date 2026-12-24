import { getTranslations } from "next-intl/server";
import { FilterChips } from "@/components/filter-chips";
import { listMinistriesQuery, listMinistryPeopleQuery } from "@/features/ministries/schemas";
import { type MinistryContext, listMinistries, listMinistryPeople } from "@/features/ministries/service";
import { MAX_PAGE_SIZE, pageOrLast } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { hrefWith } from "@/lib/href";
import { RegisterPersonDialog } from "../../people/person-form-dialog";
import { toServingRow } from "./ministry-page-rows";
import { PersonPickerDialog } from "./person-picker-dialog";
import { readPositionChoices } from "./read-positions";
import { ServingList } from "./serving-list";

type Props = { context: MinistryContext; searchParams: Record<string, string | string[] | undefined> };

const TITLE = "ministry-people";

/** The Ministries the viewer may register a new person into. */
async function readRegisterMinistries(context: MinistryContext) {
    const { data } = await listMinistries(context, listMinistriesQuery.parse({ pageSize: MAX_PAGE_SIZE }));
    return data.filter(({ canManagePeople }) => canManagePeople).map(({ id, name, color }) => ({ id, name, color }));
}

/**
 * Who serves in the Ministry, a page at a time (`?peoplePage=`): names and photos for everyone linked to the Church; its
 * leaders and the Church's administrators manage them, and see the contacts and the inactive (`?people=inactive`).
 */
export async function PeopleSection({ context, searchParams }: Props) {
    const { church, ministry } = context;
    const canManage = can(context, "ministry:manage-people");
    const seesDetails = can(context, "ministry:people-details");
    // Registering from here starts in this Ministry, among those the registrant may add people to
    const canRegister = canManage && can(context, "church:register-people");
    const filter = seesDetails && searchParams.people === "inactive" ? "inactive" : "active";
    const query = listMinistryPeopleQuery.catch(listMinistryPeopleQuery.parse({ filter })).parse({ page: searchParams.peoplePage, filter });
    const [people, positions, ministries, t] = await Promise.all([
        pageOrLast((asked) => listMinistryPeople(context, ministry.id, asked), query),
        canManage ? readPositionChoices(context) : [],
        canRegister ? readRegisterMinistries(context) : [],
        getTranslations("Ministries"),
    ]);
    const ids = { churchId: church.id, ministryId: ministry.id, ministryName: ministry.name };
    const rowOptions = { viewerId: context.link?.personId, country: church.country, canEditPositions: canManage && positions.length > 0 };

    // The rest of the address stays: the leaders' page, the order of the Positions
    const address = new URLSearchParams(
        Object.entries(searchParams).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])),
    );
    const chip = (key: "active" | "inactive", label: string) => ({
        ...{ key, label },
        href: hrefWith(`/${church.slug}/ministries/${ministry.id}`, address, {
            people: key === "active" ? null : key,
            peoplePage: null,
        }),
        count: key === filter ? people.pagination.total : undefined,
    });

    return (
        <section aria-labelledby={TITLE} className="flex max-w-2xl flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1">
                    <h2 id={TITLE} className="scroll-mt-4 text-lg font-semibold">
                        {t("peopleTitle")}
                    </h2>
                    <p className="text-sm text-muted-foreground">{seesDetails ? t("peopleDescriptionDetails") : t("peopleDescription")}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {canManage && <PersonPickerDialog kind="person" {...ids} />}
                    {canRegister && (
                        <RegisterPersonDialog
                            churchId={church.id}
                            country={church.country}
                            peoplePath={`/${church.slug}/people`}
                            canWriteNotes={can(context, "church:people-notes")}
                            canManage={can(context, "church:manage-people")}
                            ministries={ministries}
                            defaultMinistryIds={[ministry.id]}
                            openAfterRegister={false}
                        />
                    )}
                </div>
            </div>
            {seesDetails && (
                <FilterChips
                    label={t("peopleFilters")}
                    selected={filter}
                    chips={[chip("active", t("peopleActive")), chip("inactive", t("peopleInactive"))]}
                />
            )}
            <ServingList
                {...ids}
                titleId={TITLE}
                rows={people.data.map((person) => toServingRow(person, rowOptions))}
                pagination={people.pagination}
                emptyMessage={filter === "inactive" ? t("noInactivePeople") : t("noPeople")}
                canManage={canManage}
                positions={positions}
            />
        </section>
    );
}
