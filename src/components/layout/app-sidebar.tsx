"use client";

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
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarRail,
} from "@/components/ui/sidebar";
import { navigation } from "@/config/navigation";
import { can } from "@/lib/auth/permissions";
import { type SessionUser, UserMenu } from "./user-menu";

type AppSidebarProps = {
    user: SessionUser;
};

export function AppSidebar({ user }: AppSidebarProps) {
    const t = useTranslations("Nav");
    const pathname = usePathname();
    const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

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
                <SidebarGroup>
                    <SidebarGroupContent>
                        <SidebarMenu>
                            {navigation
                                .filter((item) => !item.permission || can(user, item.permission))
                                .map((item) => (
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
            </SidebarContent>
            <SidebarFooter>
                <UserMenu user={user} />
            </SidebarFooter>
            <SidebarRail />
        </Sidebar>
    );
}
