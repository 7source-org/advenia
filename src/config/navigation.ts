import {
    ArrowLeftRightIcon,
    BotIcon,
    CalendarDaysIcon,
    ChartColumnIcon,
    ChurchIcon,
    HeartHandshakeIcon,
    HouseIcon,
    KeyRoundIcon,
    LibraryIcon,
    MailCheckIcon,
    MessageCircleIcon,
    type LucideIcon,
    ScrollTextIcon,
    SettingsIcon,
    SparklesIcon,
    ShieldCheckIcon,
    UserRoundCogIcon,
    UsersRoundIcon,
    WebhookIcon,
} from "lucide-react";
import type { Messages } from "next-intl";
import type { ChurchPermission, Permission } from "@/lib/auth/permissions";

type NavTitle = keyof Messages["Nav"];

export type NavItem = {
    /** Translation key in the "Nav" namespace of messages/*.json */
    titleKey: NavTitle;
    href: string;
    icon: LucideIcon;
    /** Hidden for users without it (the page and the service check it too) */
    permission?: Permission;
};

export type ChurchNavItem = {
    titleKey: NavTitle;
    /** Path inside the Church: `/<slug>` + this ("" is the Church's Home) */
    path: string;
    icon: LucideIcon;
    /** Hidden without it in the current Church (the page and the service check it too) */
    permission: ChurchPermission;
    /** Shown only while the person may chat with the Church's assistant on their own Link */
    assistant?: true;
    /** Shown only to a Person knowledge categories are delegated to in the Church (administrators edit it in Assistant) */
    knowledge?: true;
};

// Menu of the authenticated area, in three groups. Add one entry per feature (and its "Nav" translation): Church-scoped
// screens go into `churchNavigation`, the Instance administrator's into `instanceNavigation`, the person's own into
// `personalNavigation`.

/** The screens of the Church in the URL (`/<slug>/...`), shown while one is open. */
export const churchNavigation: ChurchNavItem[] = [
    { titleKey: "home", path: "", icon: HouseIcon, permission: "church:view" },
    { titleKey: "churchChat", path: "/chat", icon: SparklesIcon, permission: "church:view", assistant: true },
    { titleKey: "churchPeople", path: "/people", icon: UsersRoundIcon, permission: "church:people" },
    { titleKey: "churchServices", path: "/services", icon: CalendarDaysIcon, permission: "church:services" },
    { titleKey: "churchSchedules", path: "/schedules", icon: CalendarDaysIcon, permission: "church:schedules" },
    { titleKey: "churchSwaps", path: "/swaps", icon: ArrowLeftRightIcon, permission: "church:swaps" },
    { titleKey: "churchMinistries", path: "/ministries", icon: HeartHandshakeIcon, permission: "church:ministries" },
    { titleKey: "churchPrivacyNotice", path: "/privacy-notice", icon: ShieldCheckIcon, permission: "church:view" },
    { titleKey: "churchSettings", path: "/settings", icon: SettingsIcon, permission: "church:settings" },
    { titleKey: "churchAssistant", path: "/assistant", icon: BotIcon, permission: "church:administer" },
    { titleKey: "churchKnowledge", path: "/knowledge", icon: LibraryIcon, permission: "church:view", knowledge: true },
    { titleKey: "churchDeliveryLog", path: "/delivery-log", icon: MailCheckIcon, permission: "church:delivery-log" },
    { titleKey: "churchReports", path: "/reports", icon: ChartColumnIcon, permission: "church:reports" },
    { titleKey: "churchAuditLog", path: "/audit-log", icon: ScrollTextIcon, permission: "church:audit" },
    { titleKey: "churchWebhooks", path: "/webhooks", icon: WebhookIcon, permission: "church:webhooks" },
];

/** Operating the Instance itself (outside any Church). */
export const instanceNavigation: NavItem[] = [
    { titleKey: "churches", href: "/churches", icon: ChurchIcon, permission: "churches:manage" },
    { titleKey: "whatsAppSettings", href: "/churches/whatsapp-settings", icon: MessageCircleIcon, permission: "instance:manage-whatsapp" },
    { titleKey: "assistant", href: "/churches/ai", icon: BotIcon, permission: "instance:manage-ai" },
    { titleKey: "users", href: "/users", icon: UserRoundCogIcon, permission: "users:read" },
    { titleKey: "auditLog", href: "/audit-log", icon: ScrollTextIcon, permission: "audit:read" },
];

/** The person's own screens, the same in every Church (account settings are in the user menu). */
export const personalNavigation: NavItem[] = [
    { titleKey: "myAssistant", href: "/settings/assistant", icon: BotIcon },
    { titleKey: "apiKeys", href: "/api-keys", icon: KeyRoundIcon },
];
