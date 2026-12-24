"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CheckIcon, LockIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { CHURCH_EXPORT_PASSWORD_MIN_LENGTH, CHURCH_EXPORT_PASSWORD_MAX_LENGTH } from "@/features/church-transfer/schemas";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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

export function ConfirmationCard({ id, title, nested = false }: { id: string; title: string; nested?: boolean }) {
    const t = useTranslations("AssistantConfirmations");
    const format = useFormatter();
    const [reviewing, setReviewing] = React.useState(false);
    const [secure, setSecure] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const { list, actions } = useChatConfirmations();
    const confirmation = list.find((c) => c.id === id);
    const heading = `${cardId(id)}-title`;
    const act = async (run: () => Promise<unknown>) => {
        setBusy(true);
        await run();
        setBusy(false);
    };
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
            id={cardId(id)}
            tabIndex={-1}
            aria-labelledby={heading}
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
            {confirmation?.status === "pending" && (
                <>
                    <p className="text-xs text-muted-foreground">
                        {t(`mode.${confirmation.mode}`)}{" "}
                        {t("until", { time: format.dateTime(new Date(confirmation.expiresAt), { timeStyle: "short" }) })}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {confirmation.mode === "conversation" ? (
                            <Button type="button" size="sm" disabled={busy} onClick={() => void act(() => actions.approve(id))}>
                                <CheckIcon aria-hidden="true" />
                                {t("approve")}
                            </Button>
                        ) : (
                            <Button type="button" size="sm" disabled={busy} onClick={() => setSecure(true)}>
                                <LockIcon aria-hidden="true" />
                                {t("approveSecurely")}
                            </Button>
                        )}
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void act(() => actions.reject(id))}>
                            <XIcon aria-hidden="true" />
                            {t("reject")}
                        </Button>
                    </div>
                </>
            )}
            {confirmation?.status === "invalidated" && isOpen(confirmation) && (
                <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2 text-xs">
                    <p>{t(confirmation.reason === "policy" ? "invalidatedPolicy" : "invalidatedStale")}</p>
                    {replacement && !reviewing && (
                        <Button type="button" size="sm" variant="outline" className="self-start" onClick={review}>
                            {t("review")}
                        </Button>
                    )}
                </div>
            )}
            {confirmation?.outcome && <p className="text-xs">{confirmation.outcome.text}</p>}
            {replacement && reviewing && <ConfirmationCard id={replacement.id} title={replacement.title} nested />}
            {confirmation && secure && <SecureForm confirmation={confirmation} onClose={() => setSecure(false)} />}
        </section>
    );
}

/** The secure form of an authenticated confirmation: in Advenia, outside the conversation, its secrets never in chat. */
function SecureForm({ confirmation, onClose }: { confirmation: Confirmation; onClose: () => void }) {
    const t = useTranslations("AssistantConfirmations");
    const id = React.useId();
    const { actions } = useChatConfirmations();
    const exporting = confirmation.operation === "export_church";
    const [acknowledged, setAcknowledged] = React.useState(false);
    const exportText = useTranslations("ChurchExport");
    const [busy, setBusy] = React.useState(false);
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
                <form
                    method="post"
                    className="flex flex-col gap-4"
                    onSubmit={async (event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        const secrets = Object.fromEntries(confirmation.secrets.map((name) => [name, String(data.get(name) ?? "")]));
                        setBusy(true);
                        const decided = await actions.approveSecurely(confirmation.id, secrets, exporting ? acknowledged : undefined);
                        setBusy(false);
                        if (decided) onClose();
                    }}>
                    <DialogHeader>
                        <DialogTitle>{t("secureTitle")}</DialogTitle>
                        <DialogDescription>{t("secureDescription")}</DialogDescription>
                    </DialogHeader>
                    <div className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
                        <p className="font-medium">{confirmation.title}</p>
                        {confirmation.lines.map((line, index) => (
                            <p key={index} className="text-xs text-muted-foreground">
                                {line}
                            </p>
                        ))}
                    </div>
                    {exporting && (
                        <Field orientation="horizontal">
                            <Checkbox id={id} aria-labelledby={id + "-label"} checked={acknowledged} onCheckedChange={setAcknowledged} />
                            <FieldLabel id={id + "-label"} htmlFor={id}>
                                {exportText("acknowledgement")}
                            </FieldLabel>
                        </Field>
                    )}
                    {confirmation.secrets.map((name) => (
                        <Field key={name}>
                            <FieldLabel htmlFor={`${id}-${name}`}>{t(`secret.${name}`)}</FieldLabel>
                            <Input
                                id={`${id}-${name}`}
                                name={name}
                                type={name === "password" ? "password" : "text"}
                                autoComplete={name === "password" ? "new-password" : "off"}
                                minLength={name === "password" ? CHURCH_EXPORT_PASSWORD_MIN_LENGTH : 1}
                                maxLength={name === "password" ? CHURCH_EXPORT_PASSWORD_MAX_LENGTH : 200}
                                required
                            />
                        </Field>
                    ))}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            {t("cancel")}
                        </Button>
                        <Button type="submit" disabled={busy || (exporting && !acknowledged)}>
                            {t("confirm")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

/** The confirmations awaiting the Person, grouped at the top of Tasks. */
export function PendingConfirmations() {
    const t = useTranslations("AssistantConfirmations");
    const open = useChatConfirmations().list.filter((c) => isOpen(c));
    if (!open.length) return null;
    return (
        <section aria-labelledby="assistant-confirmations-heading" className="flex flex-col gap-2">
            <h3 id="assistant-confirmations-heading" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {t("heading", { count: open.length })}
            </h3>
            {open.map((c) => (
                <ConfirmationCard key={c.id} id={c.id} title={c.title} />
            ))}
        </section>
    );
}
