"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { churchSlugOfPath } from "@/features/churches/slug";

/**
 * A person without a language preference sees each Church in its default language (src/i18n/request.ts). Layouts keep
 * their render across client-side navigation, so entering, leaving or switching Church refreshes the page once to
 * render the shell and the messages in the new Church's language.
 */
export function ChurchLanguageSync({ enabled }: { enabled: boolean }) {
    const pathname = usePathname();
    const router = useRouter();
    const church = churchSlugOfPath(pathname);
    const previous = useRef(church);

    useEffect(() => {
        if (previous.current === church) return;
        previous.current = church;
        if (enabled) router.refresh();
    }, [church, enabled, router]);

    return null;
}
