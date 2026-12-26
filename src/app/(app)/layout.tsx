import { cookies } from "next/headers";
import { toChatLink } from "@/components/assistant/chat-link";
import { ChurchLanguageSync } from "@/components/church-language-sync";
import { DatesInReaderTimeZone } from "@/components/dates-in-reader-time-zone";
import { AppShell } from "@/components/layout/app-shell";
import { myChurchContextsQuery } from "@/features/churches/schemas";
import { listMyChurchContexts } from "@/features/churches/service";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { delegatedChurches, listAssistantAccess } from "@/features/assistant/service";
import { countUnreadNotifications, listMyNotifications } from "@/features/notifications/service";
import { PrivateReads } from "@/hooks/use-private-read";
import { withMessages } from "@/i18n/area-messages";
import { isLocale } from "@/i18n/config";
import { requireActor, requireSession } from "@/lib/auth";
import { can, churchRolesOf, toRole } from "@/lib/auth/permissions";

// Authenticated area: the session is validated on the server here (proxy.ts only does an optimistic redirect)
async function AppLayout({ children }: { children: React.ReactNode }) {
    const { user } = await requireSession();
    const actor = await requireActor();
    const shellUser = { name: user.name, email: user.email, image: user.image, role: toRole(user.role) };
    // The Church switcher and menu: the person's own Churches (active Link, active Church) with their roles in each, as
    // the Church context resolves them; the Instance administrator also reaches every other one, read-only
    const page = { page: 1, pageSize: 100 };
    const [contexts, access, delegated, cookieStore] = await Promise.all([
        listMyChurchContexts(actor, myChurchContextsQuery.parse({ pageSize: 100 })),
        actor.via === "session" ? listAssistantAccess(actor, page) : null,
        actor.via === "session" ? delegatedChurches(actor, page) : null,
        cookies(),
    ]);
    const defaultSidebarOpen = cookieStore.get("sidebar_state")?.value !== "false";
    // The assistant a person may chat with in each of their Churches (never a minor's, which a Guardian only authorizes)
    const assistants = new Map((access?.data ?? []).filter((a) => a.canChat).map((a) => [a.churchSlug, toChatLink(a)]));
    const churches = contexts.data.map(({ slug, name, churchAdministrator, ministryLeader, hasPendingPersonalAction }) => ({
        slug,
        name,
        churchRoles: churchRolesOf({ churchAdministrator, ministryLeader }, actor),
        hasPendingPersonalAction,
        assistant: assistants.get(slug),
        knowledgeEditor: !!delegated?.data.some((church) => church.slug === slug),
    }));

    const [{ unread }, latest] = await Promise.all([
        countUnreadNotifications(actor),
        listMyNotifications(actor, myNotificationsQuery.parse({ pageSize: 8 })),
    ]);
    const notifications = {
        unread,
        latest: latest.data.map(({ id, kind, church, assignments, days, swap, churchExport, readAt, createdAt }) => ({
            id,
            kind,
            days,
            swap,
            churchExport,
            church: { id: church.id, slug: church.slug, name: church.name },
            assignments: assignments.map(({ ministry, position, startsAt, localDate, timeZone, change }) => ({
                ministry,
                position,
                startsAt,
                localDate,
                timeZone,
                change,
            })),
            read: readAt !== null,
            createdAt: createdAt.toISOString(),
        })),
    };

    return (
        <PrivateReads userId={user.id}>
            <AppShell
                notifications={notifications}
                user={shellUser}
                churches={churches}
                visitingChurchRoles={churchRolesOf(null, actor)}
                showChurchList={can(actor, "churches:manage")}
                defaultSidebarOpen={defaultSidebarOpen}>
                <ChurchLanguageSync enabled={!isLocale(user.locale)} />
                <DatesInReaderTimeZone />
                {children}
            </AppShell>
        </PrivateReads>
    );
}

export default withMessages("(app)/layout", AppLayout);
