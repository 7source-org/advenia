"use client";

import { useTranslations } from "next-intl";
import { createContext, type ReactNode, use, useState, useTransition } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { AccessResult } from "../../access-result";
import { declineInvitationAction } from "./actions";

const AnswerContext = createContext<ReturnType<typeof useTransition> | null>(null);

/**
 * The one answer under way in the Invitation, for what is inside its frame: `const [pending, start] = useAnswer()`. It lasts
 * until the page it opens arrives, and nothing else can be answered meanwhile, "Decline" included.
 */
export function useAnswer() {
    const answer = use(AnswerContext);
    if (!answer) throw new Error("useAnswer needs an InvitationFrame around it");
    return answer;
}

type InvitationFrameProps = {
    token: string;
    church: string;
    /** Who invites, and until when */
    description: string;
    /** Who is invited and to what, then the way to accept that this reader needs */
    children: ReactNode;
};

/** What the four cases of an Invitation share: which Church invites, and "Decline", which needs only the link. */
export function InvitationFrame({ token, church, description, children }: InvitationFrameProps) {
    const t = useTranslations("Invitation");
    const call = useServerAction();
    const answer = useTransition();
    const [answering] = answer;
    const [declined, setDeclined] = useState(false);
    const [confirming, setConfirming] = useState(false);

    async function decline() {
        const result = await call(declineInvitationAction, token);
        if (result.ok) setDeclined(true);
        return result;
    }

    if (declined) return <AccessResult title={t("declinedTitle")} description={t("declinedDescription")} />;

    return (
        <AnswerContext value={answer}>
            <AccessCard title={t("title", { church })} description={description}>
                <FieldGroup>
                    {children}
                    <Button type="button" variant="outline" disabled={answering} onClick={() => setConfirming(true)}>
                        {t("decline")}
                    </Button>
                </FieldGroup>
            </AccessCard>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={t("declineTitle", { church })}
                description={t("declineDescription")}
                confirmLabel={t("decline")}
                destructive
                onConfirm={decline}
            />
        </AnswerContext>
    );
}
