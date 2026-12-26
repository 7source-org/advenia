"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { buttonVariants } from "@/components/ui/button";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";

type CurrentMonthLinkProps = {
    href: string;
    titleId: string;
    onSelect: () => void;
};

/** Opens the current month, where there is no such link: the month's title then takes its focus. */
export function CurrentMonthLink({ href, titleId, onSelect }: CurrentMonthLinkProps) {
    const t = useTranslations("Services");
    const link = useRef<HTMLAnchorElement>(null);
    useFocusWhenGone(link, () => document.getElementById(titleId));
    return (
        <Link
            ref={link}
            href={href}
            prefetch={false}
            className={buttonVariants({ variant: "outline" })}
            onNavigate={(event) => {
                event.preventDefault();
                onSelect();
            }}>
            {t("currentMonth")}
        </Link>
    );
}
