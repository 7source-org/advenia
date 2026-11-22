import { AppShell } from "@/components/layout/app-shell";
import { requireSession } from "@/lib/auth";
import { toRole } from "@/lib/auth/permissions";
import { env } from "@/lib/env";

// Authenticated area: the session is validated on the server here (proxy.ts only does an optimistic redirect)
export default async function AppLayout({ children }: { children: React.ReactNode }) {
    const { user } = await requireSession();
    const shellUser = { name: user.name, email: user.email, image: user.image, role: toRole(user.role) };

    return (
        <AppShell appName={env.NEXT_PUBLIC_APP_NAME} user={shellUser}>
            {children}
        </AppShell>
    );
}
