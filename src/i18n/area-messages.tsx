import { getLocale, getMessages } from "next-intl/server";
import type { ReactNode } from "react";
import { AddedMessages } from "./added-messages";
import { type Area, type Namespace, areaNamespaces } from "./areas";
import type { messagesFor } from "./messages";

type Catalog = Awaited<ReturnType<typeof messagesFor>>;

/** The area's part of a catalog. Typed as whole, as `useTranslations` expects: the architecture test checks what is missing. */
export function messagesOf(area: Area, catalog: Catalog): Catalog {
    const namespaces: readonly Namespace[] = areaNamespaces[area];
    return Object.fromEntries(namespaces.map((namespace) => [namespace, catalog[namespace]])) as Catalog;
}

/**
 * A page or a layout with the messages of its area (`./areas.ts`), added to those of the layouts above it.
 *
 * @example
 * export default withMessages("(app)/users/page", UsersPage);
 */
export function withMessages<Props extends object>(area: Area, Screen: (props: Props) => ReactNode | Promise<ReactNode>) {
    return async function ScreenWithMessages(props: Props) {
        const [locale, catalog] = await Promise.all([getLocale(), getMessages()]);
        return (
            <AddedMessages locale={locale} messages={messagesOf(area, catalog)}>
                <Screen {...props} />
            </AddedMessages>
        );
    };
}
