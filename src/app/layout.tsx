import type { Metadata } from "next";
import "./globals.css";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Providers } from "@/components/providers";
import { messagesOf } from "@/i18n/area-messages";
import { env } from "@/lib/env";
import { cn } from "@/lib/utils";
import { fontSans } from "./fonts";

export const metadata: Metadata = {
    title: { default: env.NEXT_PUBLIC_APP_NAME, template: `%s | ${env.NEXT_PUBLIC_APP_NAME}` },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    const [locale, catalog] = await Promise.all([getLocale(), getMessages()]);

    return (
        // suppressHydrationWarning: next-themes sets the theme class before hydration
        <html lang={locale} className={cn("font-sans", fontSans.variable)} suppressHydrationWarning>
            <body>
                <NextIntlClientProvider messages={messagesOf("layout", catalog)}>
                    <Providers>{children}</Providers>
                </NextIntlClientProvider>
            </body>
        </html>
    );
}
