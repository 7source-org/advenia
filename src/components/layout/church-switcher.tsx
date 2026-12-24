"use client";

import { CheckIcon, ChevronsUpDownIcon, ListIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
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
import { NavigationLink } from "./link-pending";

export type SwitcherChurch = { slug: string; name: string; hasPendingPersonalAction: boolean };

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
    const hasPendingInOtherChurch = churches.some((church) => church.hasPendingPersonalAction && church.slug !== currentSlug);

    return (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" className="max-w-64 justify-between gap-2" />}>
                {/* The accessible name keeps the visible Church name ("Switch Church: <name>"), as WCAG 2.5.3 asks */}
                <span className="sr-only">
                    {t(hasPendingInOtherChurch ? "labelWithPending" : "label", { name: current?.name ?? t("noChurch") })}
                </span>
                {hasPendingInOtherChurch && (
                    <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" data-pending-indicator="true" />
                )}
                <span className="truncate" aria-hidden="true">
                    {current?.name ?? t("noChurch")}
                </span>
                <ChevronsUpDownIcon className="shrink-0 text-muted-foreground" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-60">
                {churches.length > 0 && (
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>{t("yourChurches")}</DropdownMenuLabel>
                        {churches.map((church) => (
                            <DropdownMenuItem
                                key={church.slug}
                                render={<NavigationLink href={`/${church.slug}`} prefetch={false} />}
                                className="gap-2">
                                {church.hasPendingPersonalAction && (
                                    <span
                                        className="size-2 shrink-0 rounded-full bg-primary"
                                        aria-hidden="true"
                                        data-pending-indicator="true"
                                    />
                                )}
                                <span className="truncate">{church.name}</span>
                                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                                    {church.hasPendingPersonalAction && (
                                        <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-medium">
                                            {t("pending")}
                                        </Badge>
                                    )}
                                    {church.slug === current?.slug && <CheckIcon className="size-4" aria-hidden="true" />}
                                </span>
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuGroup>
                )}
                {showChurchList && (
                    <>
                        {churches.length > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuItem render={<NavigationLink href="/churches" />}>
                            <ListIcon /> {t("allChurches")}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
