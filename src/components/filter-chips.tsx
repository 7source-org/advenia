import { CheckIcon } from "lucide-react";
import { useFormatter } from "next-intl";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type FilterChip = {
    key: string;
    label: string;
    /** Left out: no count shown (it isn't known without listing that filter) */
    count?: number;
    /** Where choosing it leads (the list's URL with the filter, mirroring the API's query) */
    href: string;
};

/**
 * Filter chips with counts over a list: one is chosen at a time, each a link to the list filtered by it, so the filter
 * lives in the URL. The chosen one is marked for assistive technology with `aria-current`.
 */
export function FilterChips({ chips, selected, label }: { chips: FilterChip[]; selected: string; label: string }) {
    const format = useFormatter();
    return (
        <nav aria-label={label}>
            <ul className="flex flex-wrap gap-2">
                {chips.map((chip) => {
                    const active = chip.key === selected;
                    return (
                        <li key={chip.key}>
                            <Link
                                href={chip.href}
                                scroll={false}
                                aria-current={active ? "true" : undefined}
                                className={cn(
                                    "inline-flex h-9 items-center gap-1.5 rounded-full border border-input px-4 text-[0.9375rem] font-medium pointer-coarse:h-11 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                                    active
                                        ? "border-primary bg-secondary font-semibold text-secondary-foreground"
                                        : "bg-card text-foreground hover:bg-muted",
                                )}>
                                {active && <CheckIcon className="size-3.5" aria-hidden />}
                                {chip.label}
                                {chip.count !== undefined && <span className="font-medium tabular-nums">{format.number(chip.count)}</span>}
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
