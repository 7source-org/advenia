"use client";

import { CheckIcon, ChevronsUpDownIcon, ListIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** One of the person's own Churches (their role in it shows its screens in the menu). */
export type SwitcherChurch = { slug: string; name: string; churchAdministrator: boolean };

type ChurchSwitcherProps = {
    /** The person's own Churches, by name */
    churches: SwitcherChurch[];
    /** Links to the Church list (Instance administrator) */
    showChurchList: boolean;
};

/**
 * Moves between the person's Churches. Hidden when there is nowhere else to go: one Church and no Church list. The
 * current Church is the first segment of the URL (ADR 0001), so two tabs can stay on two Churches.
 */
export function ChurchSwitcher({ churches, showChurchList }: ChurchSwitcherProps) {
    const t = useTranslations("ChurchSwitcher");
    const pathname = usePathname();
    if (churches.length <= 1 && !showChurchList) return null;

    const currentSlug = pathname.split("/")[1];
    const current = churches.find((church) => church.slug === currentSlug);

    return (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" className="max-w-64 justify-between gap-2" />}>
                {/* The accessible name keeps the visible Church name ("Switch Church: <name>"), as WCAG 2.5.3 asks */}
                <span className="sr-only">{t("label", { name: current?.name ?? t("noChurch") })}</span>
                <span className="truncate" aria-hidden>
                    {current?.name ?? t("noChurch")}
                </span>
                <ChevronsUpDownIcon className="text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
                {churches.length > 0 && (
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>{t("yourChurches")}</DropdownMenuLabel>
                        {churches.map((church) => (
                            <DropdownMenuItem key={church.slug} render={<Link href={`/${church.slug}`} />}>
                                <span className="truncate">{church.name}</span>
                                {church.slug === current?.slug && <CheckIcon className="ml-auto" aria-hidden />}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuGroup>
                )}
                {showChurchList && (
                    <>
                        {churches.length > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuItem render={<Link href="/churches" />}>
                            <ListIcon /> {t("allChurches")}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
