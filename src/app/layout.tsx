import type { Metadata } from "next";
import "./globals.css";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { Providers } from "@/components/providers";
import { messagesOf } from "@/i18n/area-messages";
import { env } from "@/lib/env";
import { cn } from "@/lib/utils";
import { fontSans } from "./fonts";

export const metadata: Metadata = {
    title: { default: env.NEXT_PUBLIC_APP_NAME, template: `%s | ${env.NEXT_PUBLIC_APP_NAME}` },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    const [locale, catalog, t] = await Promise.all([getLocale(), getMessages(), getTranslations("Common")]);

    return (
        // suppressHydrationWarning: next-themes sets the theme class before hydration
        <html lang={locale} className={cn("font-sans", fontSans.variable)} suppressHydrationWarning>
            <body>
                <a
                    href="#content"
                    className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-ring focus:outline-hidden">
                    {t("skipToContent")}
                </a>
                <NextIntlClientProvider messages={messagesOf("layout", catalog)}>
                    <Providers>{children}</Providers>
                </NextIntlClientProvider>
            </body>
        </html>
    );
}
