"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, useContext, useState, useTransition } from "react";
import { Spinner } from "@/components/ui/spinner";

type Navigation = { pendingHref: string | null; open: (href: string) => void };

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
    const open = (target: string) => {
        setHref(target);
        startNavigation(() => router.push(target));
    };
    return <NavigationContext value={{ pendingHref: pending ? href : null, open }}>{children}</NavigationContext>;
}

type NavigationLinkProps = Omit<React.ComponentProps<typeof Link>, "href" | "onNavigate"> & {
    href: string;
    /** Runs when the click opens the page here, not in another tab */
    onNavigate?: () => void;
};

/** A link of the menus that shows it is working, in `NavigationStatus` and in the `LinkPendingIcon` inside it. */
export function NavigationLink({ href, onNavigate, children, ...props }: NavigationLinkProps) {
    const navigation = useContext(NavigationContext);
    return (
        <Link
            {...props}
            href={href}
            onNavigate={(event) => {
                onNavigate?.();
                if (!navigation) return;
                event.preventDefault();
                navigation.open(href);
            }}>
            <LinkPendingContext value={navigation?.pendingHref === href}>{children}</LinkPendingContext>
        </Link>
    );
}

/** The icon inside a `NavigationLink`: a spinner in its place from the click until the page opens. */
export function LinkPendingIcon({ children }: { children: React.ReactNode }) {
    return useContext(LinkPendingContext) ? <Spinner /> : children;
}

/**
 * Shows in the header, and tells screen readers, that a page is opening. Always there, since a live region is announced
 * only when its text changes; `aria-live` in full keeps it readable while a phone's menu, a modal, hides the rest.
 */
export function NavigationStatus() {
    const t = useTranslations("Common");
    const pending = useContext(NavigationContext)?.pendingHref != null;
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
