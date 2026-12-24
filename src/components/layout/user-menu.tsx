"use client";

import { ChevronsUpDownIcon, HistoryIcon, LogOutIcon, SettingsIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { UserAvatar } from "@/components/user-avatar";
import { NavigationLink } from "./link-pending";
import type { Role } from "@/lib/auth/permissions";

/** Only signing out needs the authentication client, so the other visits do without it. */
const loadAuthClient = () => import("@/lib/auth/client");

export type SessionUser = { name: string; email: string; image?: string | null; role: Role };

export function UserMenu({ user }: { user: SessionUser }) {
    const t = useTranslations("UserMenu");
    const errors = useTranslations("Errors");
    const router = useRouter();
    const confirmSignOut = useConfirmDialog();
    // On a phone this menu is inside the one that lies over the page: a choice closes both
    const { setOpenMobile } = useSidebar();
    const closeMenu = () => setOpenMobile(false);

    const userInfo = (
        <>
            <UserAvatar user={user} />
            <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{user.name}</span>
                <span className="truncate text-xs text-muted-foreground">{user.email}</span>
            </div>
        </>
    );

    return (
        <SidebarMenu>
            <SidebarMenuItem>
                <DropdownMenu>
                    {/* Accessible name comes from the visible content (WCAG 2.5.3 "Label in Name"), so no aria-label */}
                    <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
                        <span className="sr-only">{t("label")}</span>
                        {userInfo}
                        <ChevronsUpDownIcon className="ml-auto" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="right" align="end" className="min-w-56">
                        <DropdownMenuGroup>
                            <DropdownMenuLabel className="flex items-center gap-2 font-normal">{userInfo}</DropdownMenuLabel>
                        </DropdownMenuGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem render={<NavigationLink href="/history" onNavigate={closeMenu} />}>
                            <HistoryIcon /> {t("history")}
                        </DropdownMenuItem>
                        <DropdownMenuItem render={<NavigationLink href="/settings" onNavigate={closeMenu} />}>
                            <SettingsIcon /> {t("settings")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onClick={() => {
                                confirmSignOut.show();
                                // Meanwhile the person reads the question; if it fails, confirming loads it again and tells
                                loadAuthClient().catch(() => undefined);
                            }}>
                            <LogOutIcon /> {t("signOut")}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
                <ConfirmDialog
                    open={confirmSignOut.open}
                    onOpenChange={confirmSignOut.onOpenChange}
                    title={t("signOutTitle")}
                    description={t("signOutDescription")}
                    confirmLabel={t("signOut")}
                    onConfirm={async () => {
                        const { isLostRequest, signOut } = await loadAuthClient();
                        const { error } = await signOut();
                        if (error) return { ok: false, error: errors(isLostRequest(error) ? "noConnection" : "internal") };
                        router.replace("/sign-in");
                        router.refresh();
                        return { ok: true };
                    }}
                />
            </SidebarMenuItem>
        </SidebarMenu>
    );
}
