"use client";

import { ThemeProvider } from "next-themes";
import { TimeZoneDetector } from "@/components/time-zone-detector";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
    return (
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
            <TooltipProvider>
                {children}
                <Toaster richColors closeButton />
                <TimeZoneDetector />
            </TooltipProvider>
        </ThemeProvider>
    );
}
