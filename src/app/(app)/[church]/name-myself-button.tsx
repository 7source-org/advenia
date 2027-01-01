"use client";

import { useTranslations } from "next-intl";
import { useRef, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { useServerAction } from "@/hooks/use-server-action";
import { focusableTitle } from "@/lib/focus-section-title";
import { nameMyselfAdministratorAction } from "./people/actions";

/** The read-only banner's way out: the Instance administrator becomes this Church's administrator (the Church sees it). */
export function NameMyselfButton({ churchId }: { churchId: string }) {
    const t = useTranslations("ChurchBanner");
    const call = useServerAction();
    const [pending, startTransition] = useTransition();
    const button = useRef<HTMLButtonElement>(null);
    // The banner goes away with what it said
    useFocusWhenGone(button, () => focusableTitle(document.querySelector("h1")));

    const nameMyself = () =>
        startTransition(async () => {
            const result = await call(nameMyselfAdministratorAction, churchId);
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            toast.success(t("named"));
        });

    return (
        // The Banner's action: underlined text in the strip's own color
        <PendingButton
            ref={button}
            type="button"
            variant="link"
            size="sm"
            pending={pending}
            onClick={nameMyself}
            className="ml-auto text-base font-semibold text-inherit underline underline-offset-3 focus-visible:ring-current">
            {t("nameMyself")}
        </PendingButton>
    );
}
