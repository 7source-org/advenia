"use client";

import { HouseIcon } from "lucide-react";
import Link from "next/link";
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
} from "@/components/ui/sidebar";
import { type NavItem, churchNavigation, instanceNavigation, personalNavigation } from "@/config/navigation";
import { churchSlugOfPath } from "@/features/churches/slug";
import { can, churchRolesOf } from "@/lib/auth/permissions";
import type { SwitcherChurch } from "./church-switcher";
import { type SessionUser, UserMenu } from "./user-menu";

type AppSidebarProps = {
    user: SessionUser;
    /** The person's own Churches, with their role in each */
    churches: SwitcherChurch[];
};

type MenuEntry = Pick<NavItem, "titleKey" | "href" | "icon">;

const landingEntry: MenuEntry = { titleKey: "home", href: "/", icon: HouseIcon };

/**
 * The menu: the screens of the Church in the URL (ADR 0001: two tabs, two Churches), the Instance administrator's
 * instance-level screens, and the person's own. Each Church screen shows only with its permission in that Church.
 */
export function AppSidebar({ user, churches }: AppSidebarProps) {
    const t = useTranslations("Nav");
    const pathname = usePathname();

    // The current Church and the person's standing in it, as the Church context resolves it on the server. A Church
    // that isn't one of the person's own is reachable only by an Instance administrator (read-only); for anyone else
    // that URL is the 404 page and shows no Church menu.
    const slug = churchSlugOfPath(pathname);
    const own = churches.find((church) => church.slug === slug);
    const churchRoles = slug && (own || can(user, "churches:manage")) ? churchRolesOf(own ?? null, user) : [];
    const churchEntries: MenuEntry[] = churchNavigation
        .filter((item) => can({ churchRoles }, item.permission))
        .map((item) => ({ ...item, href: `/${slug}${item.path}` }));
    const allowed = (item: NavItem) => !item.permission || can(user, item.permission);
    const instanceEntries = instanceNavigation.filter(allowed);
    // Outside a Church, Home is the landing page (the person's Church, the Church list or the "not linked" page)
    const landingEntries = churchEntries.length ? [] : [landingEntry];
    const personalEntries = personalNavigation.filter(allowed);

    const isActive = (href: string) => pathname === href || (href !== "/" && href !== `/${slug}` && pathname.startsWith(`${href}/`));

    const group = (key: string, entries: MenuEntry[], label?: string) =>
        entries.length > 0 && (
            <SidebarGroup key={key}>
                {label && <SidebarGroupLabel>{label}</SidebarGroupLabel>}
                <SidebarGroupContent>
                    <SidebarMenu>
                        {entries.map((item) => (
                            <SidebarMenuItem key={item.href}>
                                <SidebarMenuButton
                                    // The design system tells hovering (nav-hover-bg) from the current page (nav-active-bg)
                                    className="hover:bg-sidebar-hover hover:text-sidebar-foreground data-active:hover:bg-sidebar-accent data-active:hover:text-sidebar-accent-foreground"
                                    isActive={isActive(item.href)}
                                    tooltip={t(item.titleKey)}
                                    render={<Link href={item.href} />}>
                                    <item.icon />
                                    <span>{t(item.titleKey)}</span>
                                </SidebarMenuButton>
                            </SidebarMenuItem>
                        ))}
                    </SidebarMenu>
                </SidebarGroupContent>
            </SidebarGroup>
        );

    return (
        <Sidebar collapsible="icon">
            <SidebarHeader>
                {/* Not a SidebarMenuButton: it shrinks every icon inside it to 16 px, below the logo's minimum */}
                <Link
                    href="/"
                    className="flex h-12 items-center rounded-md px-2 outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:px-0">
                    <Logo />
                </Link>
            </SidebarHeader>
            <SidebarContent>
                {group("landing", landingEntries)}
                {group("church", churchEntries, own?.name ?? t("church"))}
                {group("instance", instanceEntries, t("instance"))}
                {group("personal", personalEntries, t("personal"))}
            </SidebarContent>
            <SidebarFooter>
                <UserMenu user={user} />
            </SidebarFooter>
            <SidebarRail />
        </Sidebar>
    );
}
