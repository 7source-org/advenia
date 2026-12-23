"use client";

import { unstable_rethrow, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState, useTransition } from "react";
import { FilterChips } from "@/components/filter-chips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type ListPersonsQuery, PERSON_FILTERS, PERSON_NAME_MAX_LENGTH } from "@/features/persons/schemas";
import { cn } from "@/lib/utils";
import { searchPeopleAction } from "./actions";
import { MinistryFilter } from "./ministry-filter";
import { PeopleTable } from "./people-table";
import type { MinistryOption } from "./person-form-dialog";
import { type PeoplePage, peopleHref } from "./person-view";

type PeopleListProps = {
    churchId: string;
    /** The page of the list the address asks for, without a search */
    list: PeoplePage;
    /** The filters, order and page of the address */
    query: Omit<ListPersonsQuery, "search">;
    ministries: MinistryOption[];
};

/** What came back for one request; `page` null: it failed (`error` null when no answer arrived at all). */
type Answer = { request: string; page: PeoplePage | null; error: string | null };

/**
 * The People list with its search and filters. Filters, order and page live in the address; the text searched is a
 * person's name, so it lives only here and goes to the server in the body of a Server Action. It stays while a Person
 * is opened and closed, and a reload clears it.
 */
export function PeopleList({ churchId, list, query, ministries }: PeopleListProps) {
    const t = useTranslations("People");
    const tCommon = useTranslations("Common");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [text, setText] = useState("");
    // The text last searched ("" = none), and how many times a search was asked for
    const [{ search, attempt }, setAsked] = useState({ search: "", attempt: 0 });
    const [answer, setAnswer] = useState<Answer | null>(null);
    const [turning, startTransition] = useTransition();
    const request = JSON.stringify([search, attempt, query]);

    // `list` too: a change saved in the open Person refreshes the page, and the results with it
    useEffect(() => {
        if (!search) return;
        let latest = true;
        const ask = async () => {
            const result = await searchPeopleAction(churchId, { ...query, search }).catch((error: unknown) => {
                unstable_rethrow(error);
                return null;
            });
            if (latest) setAnswer({ request, page: result?.ok ? result.data : null, error: result && !result.ok ? result.error : null });
        };
        void ask();
        return () => {
            latest = false;
        };
    }, [churchId, search, query, list, request]);

    const ask = (next: string) =>
        startTransition(() => {
            setAsked(({ attempt }) => ({ search: next, attempt: attempt + 1 }));
            if (!next) setAnswer(null);
        });
    const submit = (event: FormEvent) => {
        event.preventDefault();
        startTransition(() => {
            ask(text.trim());
            // Another search starts at its first page: both change together, once that page arrives
            if (query.page > 1) router.replace(peopleHref(pathname, searchParams, { page: null }), { scroll: false });
        });
    };

    const answered = search ? answer : null;
    const failed = answered !== null && answered.page === null;
    const shown = answered?.page ?? list;
    const busy = turning || (search !== "" && answer?.request !== request);

    const kept = new URLSearchParams({
        ...(query.ministryId && { ministryId: query.ministryId }),
        ...(query.sort !== "name:asc" && { sort: query.sort }),
    });
    // Only the filters the viewer may use: the counts leave out the others ("Login invitation" for a Ministry leader)
    const chips = PERSON_FILTERS.filter((filter) => list.counts[filter] !== undefined).map((filter) => ({
        key: filter,
        label: t(`filter.${filter}`),
        count: failed ? undefined : shown.counts[filter],
        href: peopleHref(pathname, kept, { filter: filter === "active" ? null : filter }),
    }));

    return (
        <>
            <div className="flex flex-col gap-3">
                <form role="search" method="post" onSubmit={submit} className="flex max-w-md gap-2">
                    {/* No `name` and no autocomplete: the browser neither sends the text by itself nor keeps it */}
                    <Input
                        type="search"
                        autoComplete="off"
                        maxLength={PERSON_NAME_MAX_LENGTH}
                        value={text}
                        onChange={(event) => setText(event.target.value)}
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
            <div aria-busy={busy} className={cn("transition-opacity", busy && "opacity-60")}>
                {failed ? (
                    <div role="alert" className="flex flex-col items-start gap-3 rounded-lg bg-secondary p-3 text-secondary-foreground">
                        <p>{answered.error ?? tCommon("searchFailed")}</p>
                        <Button variant="outline" size="sm" disabled={busy} onClick={() => ask(search)}>
                            {tCommon("tryAgain")}
                        </Button>
                    </div>
                ) : (
                    <PeopleTable
                        data={shown.rows}
                        pagination={shown.pagination}
                        sort={query.sort}
                        emptyMessage={answered ? t("noResultsSearch") : t("noResults")}
                    />
                )}
            </div>
        </>
    );
}
