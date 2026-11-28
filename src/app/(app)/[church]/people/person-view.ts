import type { Person } from "@/features/persons/schemas";

/** The tabs of the Person dialog (`?tab=`); a tab the viewer may not see is absent. */
export const PERSON_TABS = ["data", "privacy", "access"] as const;

export type PersonTab = (typeof PERSON_TABS)[number];

/** A Person as client components receive it (dates as ISO strings). */
export type PersonView = Omit<Person, "createdAt" | "updatedAt"> & { createdAt: string; updatedAt: string };

export const toPersonView = (person: Person): PersonView => ({
    ...person,
    createdAt: person.createdAt.toISOString(),
    updatedAt: person.updatedAt.toISOString(),
});

/** The People URL with these query parameters changed (null removes one), the rest kept. */
export function peopleHref(path: string, current: URLSearchParams, changes: Record<string, string | null>): string {
    const params = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path;
}
