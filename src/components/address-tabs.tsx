"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { Tabs } from "@/components/ui/tabs";

const ActiveTabContext = createContext<string | undefined>(undefined);

/** The tab open in the nearest `AddressTabs`, or undefined outside one. */
export const useActiveTab = () => useContext(ActiveTabContext);

/**
 * The open tab of a page, in its address (`?tab=`), with the way to another: for a component that holds its own `Tabs`, as the
 * chat does. A page of tabs uses `AddressTabs`.
 */
export function useAddressTab<Tab extends string>(tabs: readonly Tab[], first: Tab | undefined = tabs[0]) {
    const router = useRouter();
    const params = useSearchParams();
    const address = params.toString();
    const inAddress = tabs.find((tab) => tab === params.get("tab")) ?? first;
    const [open, setOpen] = useState(inAddress);
    const [seen, setSeen] = useState(address);
    if (seen !== address) {
        setSeen(address);
        setOpen(inAddress);
    }

    function change(tab: Tab) {
        setOpen(tab);
        const next = new URL(window.location.href);
        if (tab === first) next.searchParams.delete("tab");
        else next.searchParams.set("tab", tab);
        // Never `history.replaceState`: while a Server Action runs, Next.js then loads the whole page again and what is typed is
        // lost. Without a connection the address waits, since reading the page would fail and leave it.
        if (navigator.onLine) router.replace(next.pathname + next.search, { scroll: false });
    }

    return [open, change] as const;
}

type AddressTabsProps = Omit<React.ComponentProps<typeof Tabs>, "value" | "defaultValue" | "onValueChange"> & {
    /** The tabs this person has, in order; the first opens without `?tab=`, and in place of one they do not have */
    tabs: readonly string[];
};

/**
 * The tabs of a page, with the open one in its address (`?tab=`): a reload or a link opens it, also a link followed from this very
 * page. Another tab shows at once and replaces the address: each `TabsContent` is there already, and one that holds a form is
 * `keepMounted`, so what is typed in it stays.
 */
export function AddressTabs({ tabs, ...props }: AddressTabsProps) {
    const [open, change] = useAddressTab(tabs);
    return (
        <ActiveTabContext.Provider value={open}>
            <Tabs {...props} value={open} onValueChange={change} />
        </ActiveTabContext.Provider>
    );
}
