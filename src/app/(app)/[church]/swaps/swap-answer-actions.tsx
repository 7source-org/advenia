"use client";

import { CheckIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import type { SwapKind, SwapRole } from "@/features/swaps/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { acceptSwapAction, refuseSwapAction, withdrawSwapAction } from "./actions";

type Answer = "accept" | "refuse" | "withdraw";

/**
 * What the viewer can do with a Pending request: accept or refuse one received, withdraw one sent. Give it a `key` with the
 * request's id: an answer on its way belongs to its own request.
 */
export function SwapAnswerActions({
    churchId,
    swapId,
    kind,
    role,
    canAccept,
    canRefuse,
    canWithdraw,
    openHref,
}: {
    churchId: string;
    swapId: string;
    kind: SwapKind;
    role: SwapRole;
    canAccept: boolean;
    canRefuse: boolean;
    canWithdraw: boolean;
    /** The address of this request, when it is open without being in the address */
    openHref?: string;
}) {
    const t = useTranslations("Swaps");
    const router = useRouter();
    const call = useServerAction();
    const [pending, setPending] = useState<Answer | null>(null);

    async function answer(chosen: Answer) {
        setPending(chosen);
        // The page the action brings back would otherwise open the next request, with the same buttons in the same place.
        // The browser's own call, which Next.js follows: it reads nothing, so it works without a connection
        if (openHref) window.history.replaceState(null, "", openHref);
        const result =
            chosen === "accept"
                ? await call(acceptSwapAction, churchId, swapId)
                : chosen === "refuse"
                  ? await call(refuseSwapAction, churchId, swapId)
                  : await call(withdrawSwapAction, churchId, swapId);
        setPending(null);
        if (!result.ok) return toastFailure(result);
        toast.success(t(chosen === "accept" ? "acceptedToast" : chosen === "refuse" ? "refusedToast" : "withdrawnToast"));
        router.refresh();
    }

    return (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
            {role === "recipient" ? (
                <>
                    <PendingButton
                        type="button"
                        variant="outline"
                        pending={pending === "refuse"}
                        pendingLabel={t("refusing")}
                        disabled={!canRefuse || pending !== null}
                        onClick={() => answer("refuse")}>
                        <XIcon className="mr-1.5 size-4" aria-hidden="true" />
                        {t("refuse")}
                    </PendingButton>
                    <PendingButton
                        type="button"
                        pending={pending === "accept"}
                        pendingLabel={t("accepting")}
                        disabled={!canAccept || pending !== null}
                        onClick={() => answer("accept")}>
                        <CheckIcon className="mr-1.5 size-4" aria-hidden="true" />
                        {kind === "swap" ? t("acceptSwap") : t("acceptHandover")}
                    </PendingButton>
                </>
            ) : (
                <PendingButton
                    type="button"
                    variant="outline"
                    pending={pending === "withdraw"}
                    pendingLabel={t("withdrawing")}
                    disabled={!canWithdraw || pending !== null}
                    onClick={() => answer("withdraw")}>
                    <XIcon className="mr-1.5 size-4" aria-hidden="true" />
                    {t("withdrawRequest")}
                </PendingButton>
            )}
        </div>
    );
}
