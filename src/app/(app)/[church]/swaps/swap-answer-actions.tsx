"use client";

import { CheckIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import type { SwapKind, SwapRole } from "@/features/swaps/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { focusTitle, sectionTitleOf } from "@/lib/focus-section-title";
import { cn } from "@/lib/utils";
import { acceptSwapAction, refuseSwapAction, withdrawSwapAction } from "./actions";

/**
 * Once the request is answered, these buttons go away with the page the action brings back, and their dialog with them: the
 * title of the section they were in takes the focus, unless the person has already gone elsewhere.
 */
function useTitleAfterAnswer(region: RefObject<HTMLElement | null>, answered: RefObject<boolean>) {
    useLayoutEffect(
        () => () => {
            if (!answered.current || !region.current) return;
            const title = sectionTitleOf(region.current);
            queueMicrotask(() => {
                const focused = document.activeElement;
                if (!focused || focused === document.body) focusTitle(title());
            });
        },
        [region, answered],
    );
}

/**
 * What the viewer can do with a Pending request, in Swaps and on Home: accept or refuse one received, withdraw one sent.
 * Refusing and withdrawing ask first. Give it a `key` with the request's id: an answer on its way belongs to its own request.
 */
export function SwapAnswerActions({
    churchId,
    swapId,
    kind,
    role,
    otherName,
    canAccept,
    canRefuse,
    canWithdraw,
    openHref,
    describedBy,
    size,
    className,
}: {
    churchId: string;
    swapId: string;
    kind: SwapKind;
    role: SwapRole;
    /** The other person, who is told of the answer; null when the viewer may not see the name */
    otherName: string | null;
    /** False on a request received shows the button disabled: the page says why beside it (`acceptBlocker`) */
    canAccept: boolean;
    canRefuse: boolean;
    canWithdraw: boolean;
    /** The address of this request, when it is open without being in the address */
    openHref?: string;
    /** Ids of what tells this request from the others on screen */
    describedBy?: string;
    size?: "sm";
    className?: string;
}) {
    const t = useTranslations("Swaps");
    const call = useServerAction();
    const question = useConfirmDialog();
    const region = useRef<HTMLDivElement>(null);
    const answered = useRef(false);
    useTitleAfterAnswer(region, answered);
    const [accepting, setAccepting] = useState(false);
    /** The dialog closes before the page without these buttons is here */
    const [leaving, setLeaving] = useState(false);
    const received = role === "recipient";
    const name = otherName ?? t("yourColleague");

    // The page the action brings back would otherwise open the next request, with the same buttons in the same place.
    // The browser's own call, which Next.js follows: it reads nothing, so it works without a connection
    function keepOpen() {
        if (openHref) window.history.replaceState(null, "", openHref);
    }

    async function accept() {
        setAccepting(true);
        keepOpen();
        const result = await call(acceptSwapAction, churchId, swapId);
        if (!result.ok) {
            setAccepting(false);
            return toastFailure(result);
        }
        // Still accepting: the page without these buttons comes right after the result
        answered.current = true;
        toast.success(t("acceptedToast"));
    }

    async function refuseOrWithdraw() {
        keepOpen();
        const result = await call(received ? refuseSwapAction : withdrawSwapAction, churchId, swapId);
        if (result.ok) {
            answered.current = true;
            setLeaving(true);
            toast.success(t(received ? "refusedToast" : "withdrawnToast"));
        }
        return result;
    }

    if (!received && !canWithdraw) return null;
    return (
        <div ref={region} className={cn("flex flex-wrap items-center gap-2", className)}>
            {received && (
                <PendingButton
                    type="button"
                    size={size}
                    aria-describedby={describedBy}
                    pending={accepting}
                    pendingLabel={t("accepting")}
                    disabled={!canAccept || leaving}
                    onClick={accept}>
                    <CheckIcon data-icon="inline-start" aria-hidden="true" />
                    {kind === "swap" ? t("acceptSwap") : t("acceptHandover")}
                </PendingButton>
            )}
            {(received ? canRefuse : canWithdraw) && (
                <>
                    <Button
                        type="button"
                        size={size}
                        variant="outline"
                        aria-describedby={describedBy}
                        disabled={accepting || leaving}
                        onClick={question.show}>
                        <XIcon data-icon="inline-start" aria-hidden="true" />
                        {received ? t("refuse") : t("withdrawRequest")}
                    </Button>
                    <ConfirmDialog
                        {...question}
                        title={received ? t("refuseConfirmTitle") : t("withdrawConfirmTitle")}
                        description={received ? t("refuseConfirmDescription", { name }) : t("withdrawConfirmDescription", { name })}
                        confirmLabel={received ? t("refuse") : t("withdrawRequest")}
                        destructive
                        // Back to the button, unless it is about to go
                        finalFocus={() => !answered.current}
                        onConfirm={refuseOrWithdraw}
                    />
                </>
            )}
        </div>
    );
}
