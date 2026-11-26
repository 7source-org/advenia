import { ChurchLanguageSync } from "@/components/church-language-sync";
import { AppShell } from "@/components/layout/app-shell";
import { myChurchesQuery } from "@/features/churches/schemas";
import { listMyChurches } from "@/features/churches/service";
import { isLocale } from "@/i18n/config";
import { requireActor, requireSession } from "@/lib/auth";
import { can, toRole } from "@/lib/auth/permissions";

// Authenticated area: the session is validated on the server here (proxy.ts only does an optimistic redirect)
export default async function AppLayout({ children }: { children: React.ReactNode }) {
    const { user } = await requireSession();
    const actor = await requireActor();
    const shellUser = { name: user.name, email: user.email, image: user.image, role: toRole(user.role) };
    // The Church switcher and menu: the person's own Churches (the Instance administrator also reaches every one from the list)
    const churches = (await listMyChurches(actor, myChurchesQuery.parse({ pageSize: 100 }))).data.map(
        ({ slug, name, churchAdministrator }) => ({
            slug,
            name,
            churchAdministrator,
        }),
    );

    return (
        <AppShell user={shellUser} churches={churches} showChurchList={can(actor, "churches:manage")}>
            <ChurchLanguageSync enabled={!isLocale(user.locale)} />
            {children}
        </AppShell>
    );
}
