"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { buttonVariants } from "@/components/ui/button";
import { focusSectionTitle } from "@/lib/focus-section-title";

/** "Clear filters" of `NothingInFilter`. It goes away with what it says, so the focus goes to the title of the list first. */
export function ClearFiltersLink({ href }: { href: string }) {
    const t = useTranslations("Common");
    const link = useRef<HTMLAnchorElement>(null);
    return (
        <Link
            ref={link}
            href={href}
            replace
            scroll={false}
            prefetch={false}
            onNavigate={() => link.current && focusSectionTitle(link.current)}
            className={buttonVariants({ variant: "outline", size: "sm" })}>
            {t("clearFilters")}
        </Link>
    );
}
