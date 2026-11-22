import { redirect } from "next/navigation";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { getSession } from "@/lib/auth";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
    // Signed-in users don't need the sign-in/sign-up pages
    if (await getSession()) redirect("/");

    return (
        <div className="relative flex min-h-svh items-center justify-center bg-muted p-6">
            <div className="absolute top-4 right-4 flex items-center gap-1">
                <LocaleSwitcher />
                <ThemeToggle />
            </div>
            <div className="w-full max-w-sm">{children}</div>
        </div>
    );
}
