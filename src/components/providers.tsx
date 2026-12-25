"use client";

import { useTranslations } from "next-intl";
import { ThemeProvider } from "next-themes";
import { TimeZoneDetector } from "@/components/time-zone-detector";
import { ThemeColor } from "@/components/theme-color";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
    const t = useTranslations("Common");
    return (
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
            <ThemeColor />
            <TooltipProvider>
                {children}
                {/* Sonner names its region "Notifications" otherwise: the bell's name, in English whatever the language */}
                <Toaster richColors closeButton containerAriaLabel={t("toasts")} />
                <TimeZoneDetector />
            </TooltipProvider>
        </ThemeProvider>
    );
}
