import type { Metadata } from "next";
import "./globals.css";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { Providers } from "@/components/providers";
import { env } from "@/lib/env";
import { cn } from "@/lib/utils";
import { fontSans } from "./fonts";

export const metadata: Metadata = {
    title: { default: env.NEXT_PUBLIC_APP_NAME, template: `%s | ${env.NEXT_PUBLIC_APP_NAME}` },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    const locale = await getLocale();

    return (
        // suppressHydrationWarning: next-themes sets the theme class before hydration
        <html lang={locale} className={cn("font-sans", fontSans.variable)} suppressHydrationWarning>
            <body>
                <NextIntlClientProvider>
                    <Providers>{children}</Providers>
                </NextIntlClientProvider>
            </body>
        </html>
    );
}
