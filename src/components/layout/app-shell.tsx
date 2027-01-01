import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ShellAssistant } from "@/components/assistant/shell-assistant";
import type { ChatLink } from "@/components/assistant/chat-link";
import { AppSidebar } from "./app-sidebar";
import type { ChurchRole } from "@/lib/auth/permissions";
import { ChurchSwitcher } from "./church-switcher";
import { NavigationProvider, NavigationStatus } from "./link-pending";
import { type BellNotification, NotificationBell } from "./notification-bell";
import type { SessionUser } from "./user-menu";

/** One of the person's own Churches, with their roles in it as its Church context resolves them (the menu shows them). */
export type ShellChurch = {
    slug: string;
    name: string;
    churchRoles: readonly ChurchRole[];
    hasPendingPersonalAction: boolean;
    /** The Church's assistant, when the person may chat with it on their own Link there */
    assistant?: ChatLink;
    /** Knowledge categories of the Church are delegated to the person */
    knowledgeEditor?: boolean;
};

type AppShellProps = {
    user: SessionUser;
    /** The person's own Churches, for the Church switcher and the menu */
    churches: ShellChurch[];
    /** The person's roles in a Church that isn't one of their own: an Instance administrator's, read-only; else none */
    visitingChurchRoles: readonly ChurchRole[];
    /** Whether the switcher links to the Church list (Instance administrator) */
    showChurchList: boolean;
    /** The bell: unread count and the latest Notifications across the person's Churches */
    notifications: { unread: number; latest: BellNotification[] };
    /** Whether the sidebar starts expanded, read from the `sidebar_state` cookie on the server to avoid a jump */
    defaultSidebarOpen?: boolean;
    children: React.ReactNode;
};

/**
 * Frame of the authenticated area: sidebar + header + content.
 * To use a different layout in a project (top navigation, no sidebar...), replace this component —
 * e.g. start from a shadcn block (`npx shadcn@latest add sidebar-07`) — and keep its props.
 */
export function AppShell({
    user,
    churches,
    visitingChurchRoles,
    showChurchList,
    notifications,
    defaultSidebarOpen,
    children,
}: AppShellProps) {
    return (
        <NavigationProvider>
            <SidebarProvider defaultOpen={defaultSidebarOpen}>
                <AppSidebar user={user} churches={churches} visitingChurchRoles={visitingChurchRoles} />
                <SidebarInset>
                    <header
                        style={{ viewTransitionName: "app-header" }}
                        className="flex h-16 shrink-0 items-center gap-1 border-b px-4 sm:gap-2">
                        <SidebarTrigger className="-ml-1" />
                        <Separator orientation="vertical" className="data-vertical:h-5 sm:mr-2 data-vertical:self-center" />
                        <ChurchSwitcher churches={churches} showChurchList={showChurchList} />
                        <div className="ml-auto flex shrink-0 items-center sm:gap-1">
                            <NavigationStatus />
                            <NotificationBell unread={notifications.unread} notifications={notifications.latest} />
                            <LocaleSwitcher />
                            <ThemeToggle />
                        </div>
                    </header>
                    {/* The assistant's launcher floats over the bottom corner: the end of the page scrolls clear of it. */}
                    <main
                        id="content"
                        tabIndex={-1}
                        className="flex flex-1 flex-col gap-6 p-4 outline-hidden sm:p-6 has-[#assistant-launcher]:pb-24">
                        <ShellAssistant churches={churches}>{children}</ShellAssistant>
                    </main>
                </SidebarInset>
            </SidebarProvider>
        </NavigationProvider>
    );
}
