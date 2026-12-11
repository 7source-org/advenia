"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import type { ReportKind } from "@/features/reports/schemas";
import { cn } from "@/lib/utils";

type RailItem = { kind: ReportKind; title: string; description: string };

/** The Reports, a vertical rail with their descriptions (a row of chips on a phone); switching keeps the filters. */
export function ReportsRail({ slug, items }: { slug: string; items: RailItem[] }) {
    const t = useTranslations("Reports");
    const pathname = usePathname();
    const searchParams = useSearchParams();
    // Each Report sorts by its own columns: the order does not carry over
    const filters = new URLSearchParams(searchParams);
    filters.delete("sort");
    const search = filters.toString();

    return (
        <nav aria-label={t("railLabel")}>
            <ul className="flex gap-1.5 overflow-x-auto pb-1 md:flex-col md:gap-1 md:overflow-visible md:pb-0">
                {items.map(({ kind, title, description }) => {
                    const href = `/${slug}/reports/${kind}`;
                    const current = pathname === href;
                    return (
                        <li key={kind} className="shrink-0">
                            <Link
                                href={search ? `${href}?${search}` : href}
                                prefetch={false}
                                aria-current={current ? "page" : undefined}
                                className={cn(
                                    buttonVariants({ variant: current ? "secondary" : "outline", size: "sm" }),
                                    "md:h-auto md:w-full md:flex-col md:items-start md:gap-0.5 md:border-transparent md:py-2 md:text-left md:whitespace-normal",
                                    !current && "md:bg-transparent",
                                )}>
                                <span className="font-medium">{title}</span>
                                <span className="hidden text-xs font-normal text-muted-foreground md:block">{description}</span>
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
