"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { NavigationLink } from "@/components/layout/link-pending";
import { buttonVariants } from "@/components/ui/button";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";

/** Opens the current month, where there is no such link: the month's title then takes its focus. */
export function CurrentMonthLink({ href, titleId }: { href: string; titleId: string }) {
    const t = useTranslations("Services");
    const link = useRef<HTMLAnchorElement>(null);
    useFocusWhenGone(link, () => document.getElementById(titleId));
    return (
        <NavigationLink ref={link} href={href} prefetch={false} className={buttonVariants({ variant: "outline" })}>
            {t("currentMonth")}
        </NavigationLink>
    );
}
