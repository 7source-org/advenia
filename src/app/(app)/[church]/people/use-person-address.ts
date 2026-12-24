import { usePathname, useSearchParams } from "next/navigation";
import { PERSON_TABS, type PersonTab, peopleHref } from "./person-view";

/**
 * The open Person and tab, which live in the address (`?person=&tab=`). The page already sent every tab, so changing tab and
 * closing only change the address, with the browser's own history: Next.js keeps `useSearchParams` in step and nothing waits
 * for the server. Opening someone else is a link, since the page must read them.
 */
export function usePersonAddress() {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const list = () => peopleHref(pathname, searchParams, { person: null, tab: null });
    return {
        personId: searchParams.get("person"),
        tab: PERSON_TABS.find((tab) => tab === searchParams.get("tab")) ?? ("data" satisfies PersonTab),
        /** Tabs replace the address: Back leaves the Person, whatever tabs were seen */
        showTab: (tab: string) => window.history.replaceState(null, "", peopleHref(pathname, searchParams, { tab })),
        /** Back to the list; the browser's Back opens the Person again */
        close: () => window.history.pushState(null, "", list()),
        /** Back to the list from a Person who is gone, whom Back must not look for */
        leave: () => window.history.replaceState(null, "", list()),
    };
}
