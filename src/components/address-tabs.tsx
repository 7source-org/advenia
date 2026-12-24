"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Tabs } from "@/components/ui/tabs";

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
    const router = useRouter();
    const params = useSearchParams();
    const address = params.toString();
    const asked = params.get("tab");
    const inAddress = asked !== null && tabs.includes(asked) ? asked : tabs[0];
    const [open, setOpen] = useState(inAddress);
    const [seen, setSeen] = useState(address);
    if (seen !== address) {
        setSeen(address);
        setOpen(inAddress);
    }

    function change(tab: string) {
        setOpen(tab);
        const next = new URL(window.location.href);
        if (tab === tabs[0]) next.searchParams.delete("tab");
        else next.searchParams.set("tab", tab);
        // Never `history.replaceState`: while a Server Action runs, Next.js then loads the whole page again and what is typed is
        // lost. Without a connection the address waits, since reading the page would fail and leave it.
        if (navigator.onLine) router.replace(next.pathname + next.search, { scroll: false });
    }

    return <Tabs {...props} value={open} onValueChange={change} />;
}
