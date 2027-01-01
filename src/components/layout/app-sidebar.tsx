"use client";

import { useId } from "react";
import { HouseIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Logo } from "@/components/logo";
import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarRail,
    useSidebar,
} from "@/components/ui/sidebar";
import { type NavItem, churchNavigation, instanceNavigation, personalNavigation } from "@/config/navigation";
import { churchSlugOfPath } from "@/features/churches/slug";
import { type ChurchRole, can } from "@/lib/auth/permissions";
import type { ShellChurch } from "./app-shell";
import { LinkPendingIcon, NavigationLink } from "./link-pending";
import { type SessionUser, UserMenu } from "./user-menu";

type AppSidebarProps = {
    user: SessionUser;
    /** The person's own Churches, with their roles in each */
    churches: ShellChurch[];
    /** Their roles in a Church that isn't one of their own (an Instance administrator's read-only standing; else none) */
    visitingChurchRoles: readonly ChurchRole[];
};

/**
 * `prefetch: false` for a Church's screens: rendering one (a prefetch too) opens the Church, which records it as the
 * last used, or the Instance administrator's visit (src/app/(app)/[church]/current-church.ts). A late prefetch must
 * not undo a switch to another Church.
 */
type MenuEntry = Pick<NavItem, "titleKey" | "href" | "icon"> & { prefetch?: false };

const landingEntry: MenuEntry = { titleKey: "home", href: "/", icon: HouseIcon };

/**
 * The menu: the screens of the Church in the URL (ADR 0001: two tabs, two Churches), the Instance administrator's
 * instance-level screens, and the person's own. Each Church screen shows only with its permission in that Church.
 */
export function AppSidebar({ user, churches, visitingChurchRoles }: AppSidebarProps) {
    const t = useTranslations("Nav");
    const tCommon = useTranslations("Common");
    const idPrefix = useId();
    const pathname = usePathname();
    // On a phone the menu lies over the page: a choice closes it, the page already open included
    const { setOpenMobile } = useSidebar();
    const closeMenu = () => setOpenMobile(false);

    // The current Church and the person's roles in it, resolved on the server (src/app/(app)/layout.tsx). A Church
    // that isn't one of the person's own is reachable only by an Instance administrator (read-only); for anyone else
    // that URL is the 404 page and shows no Church menu.
    const slug = churchSlugOfPath(pathname);
    const own = slug ? churches.find((church) => church.slug === slug) : undefined;
    const churchRoles = slug ? (own?.churchRoles ?? visitingChurchRoles) : [];
    const churchHome = slug ? `/${slug}` : null;
    const churchEntries: MenuEntry[] = churchNavigation
        .filter(
            (item) =>
                can({ churchRoles }, item.permission) &&
                (!item.assistant || !!own?.assistant) &&
                (!item.knowledge || (!!own?.knowledgeEditor && !can({ churchRoles }, "church:administer"))),
        )
        .map((item) => ({ ...item, href: `${churchHome}${item.path}`, prefetch: false }));
    const allowed = (item: NavItem) => !item.permission || can(user, item.permission);
    const instanceEntries = instanceNavigation.filter(allowed);
    // Outside a Church, Home is the landing page (the person's Church, the Church list or the "not linked" page)
    const landingEntries = churchEntries.length ? [] : [landingEntry];
    const personalEntries = personalNavigation.filter(allowed);

    // Home pages are active only on themselves; any other screen also on the pages below it
    const matches = (href: string) => pathname === href || (href !== "/" && href !== churchHome && pathname.startsWith(`${href}/`));

    const group = (key: string, entries: MenuEntry[], label?: string) => {
        if (entries.length === 0) return null;
        const labelId = label ? `${idPrefix}-${key}` : undefined;
        return (
            <SidebarGroup key={key}>
                {label && <SidebarGroupLabel id={labelId}>{label}</SidebarGroupLabel>}
                <SidebarGroupContent>
                    <SidebarMenu aria-labelledby={labelId}>
                        {entries.map((item) => {
                            const active =
                                matches(item.href) && !entries.some(({ href }) => href.length > item.href.length && matches(href));
                            return (
                                <SidebarMenuItem key={item.href}>
                                    <SidebarMenuButton
                                        // The design system tells hovering (nav-hover-bg) from the current page (nav-active-bg)
                                        className="hover:bg-sidebar-hover hover:text-sidebar-foreground data-active:hover:bg-sidebar-accent data-active:hover:text-sidebar-accent-foreground"
                                        isActive={active}
                                        tooltip={t(item.titleKey)}
                                        render={
                                            <NavigationLink
                                                href={item.href}
                                                prefetch={item.prefetch}
                                                onNavigate={closeMenu}
                                                aria-current={active ? "page" : undefined}
                                            />
                                        }>
                                        <LinkPendingIcon>
                                            <item.icon />
                                        </LinkPendingIcon>
                                        <span>{t(item.titleKey)}</span>
                                    </SidebarMenuButton>
                                </SidebarMenuItem>
                            );
                        })}
                    </SidebarMenu>
                </SidebarGroupContent>
            </SidebarGroup>
        );
    };

    return (
        <Sidebar collapsible="icon">
            {/* The brand link and the screens are one landmark */}
            <nav aria-label={tCommon("menu")} className="flex min-h-0 flex-1 flex-col">
                <SidebarHeader>
                    {/* Not a SidebarMenuButton: it shrinks every icon inside it to 16 px, below the logo's minimum */}
                    <NavigationLink
                        href="/"
                        onNavigate={closeMenu}
                        className="flex h-12 items-center rounded-md px-2 outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:px-0">
                        <Logo />
                    </NavigationLink>
                </SidebarHeader>
                <SidebarContent>
                    {group("landing", landingEntries)}
                    {group("church", churchEntries, own?.name ?? t("church"))}
                    {group("instance", instanceEntries, t("instance"))}
                    {group("personal", personalEntries, t("personal"))}
                </SidebarContent>
            </nav>
            <SidebarFooter>
                <UserMenu user={user} />
            </SidebarFooter>
            <SidebarRail />
        </Sidebar>
    );
}
