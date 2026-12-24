"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CheckIcon, LockIcon, XIcon } from "lucide-react";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { useServerAction } from "@/hooks/use-server-action";
import { cn } from "@/lib/utils";
import type { Confirmation } from "./chat-api";
import { type ChatConfirmations, isOpen } from "./use-confirmations";

// An action of the assistant awaiting the Person's approval: inline in the conversation it came from and grouped at the
// top of Tasks. A `conversation` one is approved here; an `authenticated` one in a secure form outside the chat text,
// which alone asks for the secrets the action needs. An invalidated one is an alert pointing to its refreshed request.

/** The Link's confirmations, for the cards: one deep in a message renders when they change, and the message does not. */
export const ChatConfirmationsContext = React.createContext<ChatConfirmations | null>(null);
function useChatConfirmations() {
    const confirmations = React.use(ChatConfirmationsContext);
    if (!confirmations) throw new Error("A confirmation needs <ChatConfirmationsContext> above it");
    return confirmations;
}

/** The DOM id of a confirmation's card, so a review can move focus to the refreshed one. */
const cardId = (id: string) => `assistant-confirmation-${id}`;

type CardProps = {
    id: string;
    title: string;
    nested?: boolean;
    /** What takes the focus when the whole card goes away with it, as in a list of what is still open */
    next?: React.RefObject<HTMLElement | null>;
};

export function ConfirmationCard({ id, title, nested = false, next }: CardProps) {
    const t = useTranslations("AssistantConfirmations");
    const [reviewing, setReviewing] = React.useState(false);
    const { list } = useChatConfirmations();
    const card = React.useRef<HTMLElement>(null);
    useFocusWhenGone(card, () => next?.current);
    const confirmation = list.find((c) => c.id === id);
    const heading = `${cardId(id)}-title`;
    const changed = confirmation?.status === "invalidated" && isOpen(confirmation);
    // The refreshed request: focused where it is already shown (Tasks lists it too), otherwise shown here first.
    const review = () => {
        const shown = document.getElementById(cardId(confirmation!.replacedById!));
        if (shown) return shown.focus();
        setReviewing(true);
        requestAnimationFrame(() => document.getElementById(cardId(confirmation!.replacedById!))?.focus());
    };
    const replacement = confirmation?.replacedById && list.find((c) => c.id === confirmation.replacedById);
    return (
        <section
            ref={card}
            id={cardId(id)}
            tabIndex={-1}
            aria-labelledby={heading}
            aria-describedby={changed ? `${cardId(id)}-changed` : undefined}
            className={cn(
                "flex w-full flex-col gap-2 rounded-xl border bg-background p-3 text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                nested && "mt-1",
            )}>
            <div className="flex items-start justify-between gap-2">
                <h3 id={heading} className="text-sm font-semibold">
                    {confirmation?.title ?? title}
                </h3>
                {confirmation && (
                    <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
                        {t(`status.${confirmation.status}`)}
                    </span>
                )}
            </div>
            {confirmation && confirmation.lines.length > 0 && (
                <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                    {confirmation.lines.map((line, index) => (
                        <li key={index}>{line}</li>
                    ))}
                </ul>
            )}
            {confirmation?.status === "pending" && <Decision confirmation={confirmation} next={() => card.current ?? next?.current} />}
            {changed && (
                <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2 text-xs">
                    <p id={`${cardId(id)}-changed`}>{t(confirmation.reason === "policy" ? "invalidatedPolicy" : "invalidatedStale")}</p>
                    {replacement && !reviewing && (
                        <Button type="button" size="sm" variant="outline" className="self-start" onClick={review}>
                            {t("review")}
                        </Button>
                    )}
                </div>
            )}
            {confirmation?.outcome && <p className="text-xs">{confirmation.outcome.text}</p>}
            {replacement && reviewing && <ConfirmationCard id={replacement.id} title={replacement.title} nested />}
        </section>
    );
}

const loadSecureForm = () => import("./secure-form");

/** What the Person may do with a pending confirmation. It goes away once decided, or changed elsewhere. */
function Decision({ confirmation, next }: { confirmation: Confirmation; next: () => HTMLElement | null | undefined }) {
    const t = useTranslations("AssistantConfirmations");
    const format = useFormatter();
    const { id, mode } = confirmation;
    const { actions } = useChatConfirmations();
    const [deciding, setDeciding] = React.useState<"approve" | "reject" | null>(null);
    const [SecureForm, setSecureForm] = React.useState<Awaited<ReturnType<typeof loadSecureForm>>["SecureForm"] | null>(null);
    const [opening, startOpening] = React.useTransition();
    const call = useServerAction();
    const opener = React.useRef<HTMLButtonElement>(null);
    const buttons = React.useRef<HTMLDivElement>(null);
    useFocusWhenGone(buttons, next);
    const decide = async (action: "approve" | "reject") => {
        setDeciding(action);
        await actions[action](id);
        setDeciding(null);
    };
    const openSecurely = () =>
        startOpening(async () => {
            const result = await call(async () => {
                const loaded = await loadSecureForm();
                setSecureForm(() => loaded.SecureForm);
                return { ok: true };
            });
            if (!result.ok) toastFailure(result);
        });
    return (
        <>
            <p className="text-xs text-muted-foreground">
                {t(`mode.${mode}`)} {t("until", { time: format.dateTime(new Date(confirmation.expiresAt), { timeStyle: "short" }) })}
            </p>
            <div ref={buttons} className="flex flex-wrap gap-2">
                {mode === "conversation" ? (
                    <PendingButton
                        type="button"
                        size="sm"
                        pending={deciding === "approve"}
                        disabled={deciding === "reject"}
                        onClick={() => void decide("approve")}>
                        <CheckIcon aria-hidden="true" />
                        {t("approve")}
                    </PendingButton>
                ) : (
                    <PendingButton ref={opener} type="button" size="sm" pending={opening} disabled={!!deciding} onClick={openSecurely}>
                        <LockIcon aria-hidden="true" />
                        {t("approveSecurely")}
                    </PendingButton>
                )}
                <PendingButton
                    type="button"
                    size="sm"
                    variant="outline"
                    pending={deciding === "reject"}
                    disabled={deciding === "approve"}
                    onClick={() => void decide("reject")}>
                    <XIcon aria-hidden="true" />
                    {t("reject")}
                </PendingButton>
            </div>
            {SecureForm && (
                <SecureForm
                    confirmation={confirmation}
                    opener={opener}
                    approve={actions.approveSecurely}
                    next={next}
                    onClose={() => setSecureForm(null)}
                />
            )}
        </>
    );
}

/** The confirmations awaiting the Person, grouped at the top of Tasks. */
export function PendingConfirmations({ headingRef }: { headingRef: React.RefObject<HTMLElement | null> }) {
    const t = useTranslations("AssistantConfirmations");
    const open = useChatConfirmations().list.filter((c) => isOpen(c));
    if (!open.length) return null;
    return (
        <section aria-labelledby="assistant-confirmations-heading" className="flex flex-col gap-2">
            <h3 id="assistant-confirmations-heading" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {t("heading", { count: open.length })}
            </h3>
            {open.map((c) => (
                <ConfirmationCard key={c.id} id={c.id} title={c.title} next={headingRef} />
            ))}
        </section>
    );
}
