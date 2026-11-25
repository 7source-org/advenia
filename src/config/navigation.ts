import { ChurchIcon, HouseIcon, KeyRoundIcon, ScrollTextIcon, type LucideIcon, UsersIcon, WebhookIcon } from "lucide-react";
import type { Messages } from "next-intl";
import type { Permission } from "@/lib/auth/permissions";

export type NavItem = {
    /** Translation key in the "Nav" namespace of messages/*.json */
    titleKey: keyof Messages["Nav"];
    href: string;
    icon: LucideIcon;
    /** Hidden for users without it (the page and the service check it too) */
    permission?: Permission;
};

// Main menu of the authenticated area. Add one entry per feature (and its "Nav" translation).
export const navigation: NavItem[] = [
    { titleKey: "home", href: "/", icon: HouseIcon },
    { titleKey: "churches", href: "/churches", icon: ChurchIcon, permission: "churches:manage" },
    { titleKey: "users", href: "/users", icon: UsersIcon, permission: "users:read" },
    { titleKey: "apiKeys", href: "/api-keys", icon: KeyRoundIcon },
    { titleKey: "webhooks", href: "/webhooks", icon: WebhookIcon, permission: "webhooks:manage" },
    { titleKey: "auditLog", href: "/audit-log", icon: ScrollTextIcon, permission: "audit:read" },
];
