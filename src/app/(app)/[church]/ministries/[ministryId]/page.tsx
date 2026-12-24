import { ArrowLeftIcon, MailIcon, PhoneIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { FilterChips } from "@/components/filter-chips";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { UserAvatar } from "@/components/user-avatar";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listMinistriesQuery, listMinistryLeadersQuery, listMinistryPeopleQuery } from "@/features/ministries/schemas";
import { listMinistries, listMinistryLeaders, listMinistryPeople, resolveMinistryContext } from "@/features/ministries/service";
import { listPositionsQuery } from "@/features/positions/schemas";
import { listPositions } from "@/features/positions/service";
import { ApiError } from "@/lib/api/errors";
import { MAX_PAGE_SIZE } from "@/lib/api/pagination";
import { can } from "@/lib/auth/permissions";
import { formatPhone } from "@/lib/phone";
import { currentChurch } from "../../current-church";
import { AskAssistant } from "../../ask-assistant";
import { RegisterPersonDialog } from "../../people/person-form-dialog";
import { MinistryTile } from "../ministry-appearance";
import { LeaderActions } from "./leader-actions";
import { MinistryNoteSection } from "./ministry-note-section";
import { PersonPickerDialog } from "./person-picker-dialog";
import { PersonPositionsDialog } from "./person-positions-dialog";
import { PositionsSection } from "./positions-section";
import { ServingActions } from "./serving-actions";

type MinistryPageProps = {
    params: Promise<{ church: string; ministryId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** The Ministry of the URL for the viewer; one out of reach (another Church's, deleted, unknown) is the 404 page. */
async function currentMinistry({ params }: Pick<MinistryPageProps, "params">) {
    const { church, ministryId } = await params;
    const context = await currentChurch(church);
    if (!can(context, "church:ministries")) notFound();
    try {
        return await resolveMinistryContext(context, ministryId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
}

export async function generateMetadata(props: MinistryPageProps): Promise<Metadata> {
    const { ministry } = await currentMinistry(props);
    return { title: ministry.name };
}

/**
 * A Ministry, its leaders and who serves in it: seen by everyone linked to the Church (names and photos); its leaders
 * and the Church's administrators manage both, and see the contacts and the inactive (`?people=inactive`).
 */
export default async function MinistryPage(props: MinistryPageProps) {
    const context = await currentMinistry(props);
    const { church, ministry } = context;
    const myPersonId = context.link?.personId;
    const canManageLeaders = can(context, "ministry:manage-leaders");
    const canManagePeople = can(context, "ministry:manage-people");
    const seesDetails = can(context, "ministry:people-details");
    const searchParams = await props.searchParams;
    const filter = seesDetails && searchParams.people === "inactive" ? "inactive" : "active";
    const t = await getTranslations("Ministries");
    const tPeople = await getTranslations("People");
    const [leaders, people, positionsPage] = await Promise.all([
        listMinistryLeaders(context, ministry.id, listMinistryLeadersQuery.parse({ pageSize: MAX_PAGE_SIZE })),
        listMinistryPeople(context, ministry.id, listMinistryPeopleQuery.parse({ pageSize: MAX_PAGE_SIZE, filter })),
        canManagePeople
            ? listPositions(context, ministry.id, listPositionsQuery.parse({ pageSize: MAX_PAGE_SIZE }))
            : Promise.resolve(null),
    ]);
    const activeExplicitPositions = (positionsPage?.data ?? [])
        .filter((position): position is typeof position & { name: string } => !position.implicit && position.name !== null)
        .map(({ id, name }) => ({ id, name }));
    // Registering from here starts in this Ministry, among those the registrant may add people to
    const canRegister = canManagePeople && can(context, "church:register-people");
    const ministries = canRegister
        ? (await listMinistries(context, listMinistriesQuery.parse({ pageSize: MAX_PAGE_SIZE }))).data
              .filter(({ canManagePeople: manages }) => manages)
              .map(({ id, name, color }) => ({ id, name, color }))
        : [];
    const path = `/${church.slug}/ministries/${ministry.id}`;

    return (
        <>
            <Link
                href={`/${church.slug}/ministries`}
                prefetch={false}
                className={buttonVariants({ variant: "ghost", className: "self-start" })}>
                <ArrowLeftIcon /> {t("backToList")}
            </Link>
            <div className="flex flex-wrap items-start gap-4">
                <MinistryTile icon={ministry.icon} color={ministry.color} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <h1 className="type-title break-words">{ministry.name}</h1>
                    <div className="flex flex-wrap gap-1">
                        {context.leading && <Badge variant="secondary">{t("youLead")}</Badge>}
                        {context.serving && <Badge variant="secondary">{t("youServe")}</Badge>}
                    </div>
                    {ministry.description && <p className="max-w-prose break-words text-muted-foreground">{ministry.description}</p>}
                </div>
                <AskAssistant context={context} about={{ subject: "ministry", ministryId: ministry.id }} />
                {context.serving && myPersonId && (
                    <ServingActions
                        churchId={church.id}
                        ministryId={ministry.id}
                        ministryName={ministry.name}
                        person={{ personId: myPersonId, name: "" }}
                        self
                    />
                )}
            </div>
            <section aria-labelledby="ministry-leaders" className="flex max-w-2xl flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-1">
                        <h2 id="ministry-leaders" className="text-lg font-semibold">
                            {t("leadersTitle")}
                        </h2>
                        <p className="text-sm text-muted-foreground">{t("leadersDescription")}</p>
                    </div>
                    {canManageLeaders && (
                        <PersonPickerDialog kind="leader" churchId={church.id} ministryId={ministry.id} ministryName={ministry.name} />
                    )}
                </div>
                {leaders.data.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">{t("noLeader")}</p>
                ) : (
                    <ul aria-labelledby="ministry-leaders" className="divide-y rounded-lg border">
                        {leaders.data.map((leader) => (
                            <li key={leader.personId} className="flex items-center gap-3 px-4 py-3">
                                <UserAvatar user={{ name: leader.name, image: leader.photo }} />
                                <span className="min-w-0 flex-1 break-words">
                                    {leader.name}
                                    {leader.minor && (
                                        <Badge variant="secondary" className="ml-2">
                                            {tPeople("minor")}
                                        </Badge>
                                    )}
                                    {leader.personId === myPersonId && <span className="ml-1 text-muted-foreground">{t("you")}</span>}
                                </span>
                                {canManageLeaders && (
                                    <LeaderActions
                                        churchId={church.id}
                                        ministryId={ministry.id}
                                        ministryName={ministry.name}
                                        leader={leader}
                                        self={leader.personId === myPersonId}
                                    />
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>
            <MinistryNoteSection
                churchId={church.id}
                ministryId={ministry.id}
                note={ministry.note}
                version={ministry.updatedAt.toISOString()}
                canEdit={can(context, "ministry:edit-note")}
            />
            <PositionsSection context={context} searchParams={searchParams} />
            <section aria-labelledby="ministry-people" className="flex max-w-2xl flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-1">
                        <h2 id="ministry-people" className="text-lg font-semibold">
                            {t("peopleTitle")}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            {seesDetails ? t("peopleDescriptionDetails") : t("peopleDescription")}
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {canManagePeople && (
                            <PersonPickerDialog kind="person" churchId={church.id} ministryId={ministry.id} ministryName={ministry.name} />
                        )}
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
                        chips={[
                            {
                                key: "active",
                                label: t("peopleActive"),
                                href: path,
                                count: filter === "active" ? people.pagination.total : undefined,
                            },
                            {
                                key: "inactive",
                                label: t("peopleInactive"),
                                href: `${path}?people=inactive`,
                                count: filter === "inactive" ? people.pagination.total : undefined,
                            },
                        ]}
                    />
                )}
                {people.data.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
                        {filter === "inactive" ? t("noInactivePeople") : t("noPeople")}
                    </p>
                ) : (
                    <ul aria-labelledby="ministry-people" className="divide-y rounded-lg border">
                        {people.data.map((person) => (
                            <li key={person.personId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <UserAvatar user={{ name: person.name, image: person.photo }} />
                                <span className="flex min-w-0 flex-1 flex-col">
                                    <span className="break-words">
                                        {person.name}
                                        {person.personId === myPersonId && <span className="ml-1 text-muted-foreground">{t("you")}</span>}
                                        {person.minor && (
                                            <Badge variant="secondary" className="ml-2">
                                                {tPeople("minor")}
                                            </Badge>
                                        )}
                                        {person.active === false && (
                                            <Badge variant="destructive" className="ml-2">
                                                {t("inactive")}
                                            </Badge>
                                        )}
                                    </span>
                                    {(person.phone || person.email) && (
                                        <span className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                                            {person.phone && (
                                                <a href={`tel:${person.phone}`} className="inline-flex items-center gap-1 hover:underline">
                                                    <PhoneIcon className="size-3.5" aria-hidden />{" "}
                                                    {formatPhone(person.phone, church.country)}
                                                </a>
                                            )}
                                            {person.email && (
                                                <a
                                                    href={`mailto:${person.email}`}
                                                    className="inline-flex items-center gap-1 break-all hover:underline">
                                                    <MailIcon className="size-3.5" aria-hidden /> {person.email}
                                                </a>
                                            )}
                                        </span>
                                    )}
                                    {person.active !== false &&
                                        ((!person.allPositions && person.positions.length > 0) ||
                                            (canManagePeople && person.hasNoActivePositions)) && (
                                            <span className="mt-1 flex flex-wrap gap-1">
                                                {!person.allPositions &&
                                                    person.positions.map((position) => (
                                                        <Badge key={position.id} variant="outline" className="text-muted-foreground">
                                                            {position.name}
                                                        </Badge>
                                                    ))}
                                                {canManagePeople && person.hasNoActivePositions && (
                                                    <Badge variant="destructive">{t("personNoActivePositions")}</Badge>
                                                )}
                                            </span>
                                        )}
                                </span>
                                {canManagePeople && (
                                    <div className="flex flex-wrap items-center gap-2">
                                        {person.active !== false && activeExplicitPositions.length > 0 && person.updatedAt && (
                                            <PersonPositionsDialog
                                                churchId={church.id}
                                                ministryId={ministry.id}
                                                ministryName={ministry.name}
                                                person={{ ...person, version: person.updatedAt.toISOString() }}
                                                activePositions={activeExplicitPositions}
                                            />
                                        )}
                                        {person.personId !== myPersonId && (
                                            <ServingActions
                                                churchId={church.id}
                                                ministryId={ministry.id}
                                                ministryName={ministry.name}
                                                person={person}
                                                self={false}
                                            />
                                        )}
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>
            <WelcomePhrase subject="ministries" />
        </>
    );
}
