import { ChurchLanguageSync } from "@/components/church-language-sync";
import { AppShell } from "@/components/layout/app-shell";
import { myChurchContextsQuery } from "@/features/churches/schemas";
import { listMyChurchContexts } from "@/features/churches/service";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { countUnreadNotifications, listMyNotifications } from "@/features/notifications/service";
import { isLocale } from "@/i18n/config";
import { requireActor, requireSession } from "@/lib/auth";
import { can, churchRolesOf, toRole } from "@/lib/auth/permissions";

// Authenticated area: the session is validated on the server here (proxy.ts only does an optimistic redirect)
export default async function AppLayout({ children }: { children: React.ReactNode }) {
    const { user } = await requireSession();
    const actor = await requireActor();
    const shellUser = { name: user.name, email: user.email, image: user.image, role: toRole(user.role) };
    // The Church switcher and menu: the person's own Churches (active Link, active Church) with their roles in each, as
    // the Church context resolves them; the Instance administrator also reaches every other one, read-only
    const churches = (await listMyChurchContexts(actor, myChurchContextsQuery.parse({ pageSize: 100 }))).data.map(
        ({ slug, name, churchAdministrator, ministryLeader, hasPendingPersonalAction }) => ({
            slug,
            name,
            churchRoles: churchRolesOf({ churchAdministrator, ministryLeader }, actor),
            hasPendingPersonalAction,
        }),
    );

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
        <AppShell
            notifications={notifications}
            user={shellUser}
            churches={churches}
            visitingChurchRoles={churchRolesOf(null, actor)}
            showChurchList={can(actor, "churches:manage")}>
            <ChurchLanguageSync enabled={!isLocale(user.locale)} />
            {children}
        </AppShell>
    );
}
