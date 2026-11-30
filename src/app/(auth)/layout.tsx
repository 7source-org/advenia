import { LocaleSwitcher } from "@/components/locale-switcher";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="relative flex min-h-svh items-center justify-center bg-muted p-6">
            <div className="absolute top-4 right-4 flex items-center gap-1">
                <LocaleSwitcher />
                <ThemeToggle />
            </div>
            <div className="flex w-full max-w-sm has-[.privacy-management]:max-w-3xl has-[.privacy-export]:max-w-3xl flex-col gap-6">
                <Logo className="justify-center" />
                {children}
            </div>
        </div>
    );
}
