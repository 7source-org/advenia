import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "./app-sidebar";
import { ChurchSwitcher, type SwitcherChurch } from "./church-switcher";
import type { SessionUser } from "./user-menu";

type AppShellProps = {
    appName: string;
    user: SessionUser;
    /** The person's own Churches, for the Church switcher */
    churches: SwitcherChurch[];
    /** Whether the switcher links to the Church list (Instance administrator) */
    showChurchList: boolean;
    children: React.ReactNode;
};

/**
 * Frame of the authenticated area: sidebar + header + content.
 * To use a different layout in a project (top navigation, no sidebar...), replace this component —
 * e.g. start from a shadcn block (`npx shadcn@latest add sidebar-07`) — and keep its props.
 */
export function AppShell({ appName, user, churches, showChurchList, children }: AppShellProps) {
    return (
        <SidebarProvider>
            <AppSidebar appName={appName} user={user} />
            <SidebarInset>
                <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
                    <SidebarTrigger className="-ml-1" />
                    <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
                    <ChurchSwitcher churches={churches} showChurchList={showChurchList} />
                    <div className="ml-auto flex items-center gap-1">
                        <LocaleSwitcher />
                        <ThemeToggle />
                    </div>
                </header>
                <main className="flex flex-1 flex-col gap-6 p-6">{children}</main>
            </SidebarInset>
        </SidebarProvider>
    );
}
