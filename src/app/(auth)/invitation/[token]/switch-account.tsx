"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { useServerAction } from "@/hooks/use-server-action";
import { useAnswer } from "./invitation-frame";

/** Another account is signed in here: it signs out first, and the page then offers to sign in as the invitee. */
export function SwitchAccount({ email, signedInAs }: { email: string; signedInAs: string }) {
    const t = useTranslations("Invitation");
    const authRefusal = useAuthRefusal();
    const router = useRouter();
    const call = useServerAction();
    const [pending, start] = useAnswer();

    // The authentication client comes with the click: a load that fails is told as any lost connection
    async function signOut() {
        const { signOut } = await import("@/lib/auth/client");
        const { error } = await signOut();
        if (!error) return { ok: true as const };
        const refusal = authRefusal(error);
        return refusal.code === "NO_CONNECTION" ? refusal : { ok: false as const, error: t("signOutFailed") };
    }

    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const leave = () => {
        setFailure(undefined);
        start(async () => {
            const result = await call(signOut);
            if (result.ok) router.refresh();
            else setFailure(result);
        });
    };

    return (
        <>
            <p className="text-sm break-words text-muted-foreground">{t("signedInAsOther", { current: signedInAs, email })}</p>
            <ActionFailure failure={failure} />
            <PendingButton type="button" pending={pending} onClick={leave}>
                {t("signOut")}
            </PendingButton>
        </>
    );
}
