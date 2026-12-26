import type { Metadata } from "next";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { withMessages } from "@/i18n/area-messages";

// Signing in may carry the address of an Invitation to return to, token included
export const metadata: Metadata = { referrer: "no-referrer" };

/** What surrounds the pages outside the shell. Each page puts its content in an `AccessFrame`, whose width it chooses. */
function AuthLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="relative flex min-h-svh items-center justify-center bg-muted p-6">
            <div className="absolute top-4 right-4 flex items-center gap-1">
                <LocaleSwitcher />
                <ThemeToggle />
            </div>
            <main id="content" tabIndex={-1} className="flex w-full justify-center outline-hidden">
                {children}
            </main>
        </div>
    );
}

export default withMessages("(auth)/layout", AuthLayout);
