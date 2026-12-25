"use client";

import { type Locale, NextIntlClientProvider, useMessages } from "next-intl";
import { type ReactNode, useMemo } from "react";

type AddedMessagesProps = { locale: Locale; messages: ReturnType<typeof useMessages>; children: ReactNode };

/**
 * Adds messages to those already here: a nested provider alone would replace them. Joined in the browser, so that a navigation
 * or a refresh does not send the outer ones again. Dates keep the outer time zone and formats.
 */
export function AddedMessages({ locale, messages, children }: AddedMessagesProps) {
    const inherited = useMessages();
    const all = useMemo(() => ({ ...inherited, ...messages }), [inherited, messages]);
    return (
        <NextIntlClientProvider locale={locale} messages={all}>
            {children}
        </NextIntlClientProvider>
    );
}
