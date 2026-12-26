"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, use, useState, useTransition } from "react";
import { Spinner } from "@/components/ui/spinner";

type Navigation = {
    pendingHref: string | null;
    /** `scroll: false` stays where the page is, as on a `Link` */
    open: (href: string, options?: { scroll: false }) => void;
    replace: (href: string) => void;
};

const NavigationContext = createContext<Navigation | null>(null);
const LinkPendingContext = createContext(false);

/**
 * Holds, for the shell, which `NavigationLink` was clicked until its page opens. The shell holds it, and not the link
 * (Next's `useLinkStatus`), because a menu that closes with the click takes the link away with it.
 */
export function NavigationProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const [href, setHref] = useState<string | null>(null);
    const [pending, startNavigation] = useTransition();
    const start = (target: string, navigate: () => void) => {
        setHref(target);
        startNavigation(navigate);
    };
    const open: Navigation["open"] = (target, options) =>
        start(target, () => (options ? router.push(target, options) : router.push(target)));
    const replace = (target: string) => start(target, () => router.replace(target, { scroll: false }));
    return <NavigationContext value={{ pendingHref: pending ? href : null, open, replace }}>{children}</NavigationContext>;
}

/**
 * For a list whose filters, order and page live in the address: `reloading` while this same page opens with other ones,
 * and `replace`, which changes them where the history is, keeps the scroll and shows as a clicked `NavigationLink` does.
 */
export function useListAddress() {
    const navigation = use(NavigationContext);
    const router = useRouter();
    const pathname = usePathname();
    return {
        reloading: navigation?.pendingHref?.split(/[?#]/)[0] === pathname,
        push: navigation
            ? (href: string) => navigation.open(href, { scroll: false })
            : (href: string) => router.push(href, { scroll: false }),
        replace: navigation?.replace ?? ((href: string) => router.replace(href, { scroll: false })),
    };
}

type NavigationLinkProps = Omit<React.ComponentProps<typeof Link>, "href" | "onNavigate"> & {
    href: string;
    /** Runs when the click opens the page here, not in another tab */
    onNavigate?: () => void;
};

/**
 * A link of the menus, or to a page of a list, that shows it is working, in `NavigationStatus` and in the `LinkPendingIcon` inside
 * it. With `replace`, a filter: it takes the place of the address and keeps the scroll.
 */
export function NavigationLink({ href, onNavigate, scroll, replace, children, ...props }: NavigationLinkProps) {
    const navigation = use(NavigationContext);
    return (
        <Link
            {...props}
            href={href}
            scroll={scroll}
            replace={replace}
            onNavigate={(event) => {
                onNavigate?.();
                if (!navigation) return;
                event.preventDefault();
                if (replace) return navigation.replace(href);
                navigation.open(href, scroll === false ? { scroll } : undefined);
            }}>
            <LinkPendingContext value={navigation?.pendingHref === href}>{children}</LinkPendingContext>
        </Link>
    );
}

/** The icon inside a `NavigationLink`: a spinner in its place from the click until the page opens. */
export function LinkPendingIcon({ children }: { children: React.ReactNode }) {
    return use(LinkPendingContext) ? <Spinner /> : children;
}

/**
 * Shows in the header, and tells screen readers, that a page is opening. Always there, since a live region is announced
 * only when its text changes; `aria-live` in full keeps it readable while a phone's menu, a modal, hides the rest.
 */
export function NavigationStatus() {
    const t = useTranslations("Common");
    const pending = use(NavigationContext)?.pendingHref != null;
    return (
        <span aria-live="polite">
            {pending && (
                <>
                    <Spinner />
                    <span className="sr-only">{t("loadingPage")}</span>
                </>
            )}
        </span>
    );
}
