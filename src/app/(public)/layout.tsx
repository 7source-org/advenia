import { LocaleSwitcher } from "@/components/locale-switcher";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

/** Public pages a Church shows anyone, signed in or not (its Privacy notice): outside the shell, wider than sign-in. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="relative flex min-h-svh justify-center bg-muted px-4 py-16 sm:px-6">
            <div className="absolute top-4 right-4 flex items-center gap-1">
                <LocaleSwitcher />
                <ThemeToggle />
            </div>
            <div className="flex w-full max-w-3xl flex-col gap-6">
                <Logo className="justify-center" />
                {children}
            </div>
        </div>
    );
}
