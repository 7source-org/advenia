"use client";

import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useServerAction } from "@/hooks/use-server-action";
import { cancelInvitationAction, sendInvitationAction } from "./actions";
import { type InvitationView, type PersonView, invitationText } from "./person-view";

type PersonProps = { churchId: string; person: PersonView };
type StateProps = PersonProps & { invitation: InvitationView; canInvite: boolean };

/** The Access tab of a Person without a login: their Invitation to one, a component for each state it may be in. */
export function InvitationAccess({ canInvite, ...props }: PersonProps & { canInvite: boolean }) {
    const t = useTranslations("People");
    const { invitation } = props.person;
    const State = invitation && (invitation.sentAt === null ? UnsentInvitation : SENT_STATES[invitation.state]);
    return (
        <section className="flex max-w-prose flex-col items-start gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("login")}</h3>
            <p className="text-muted-foreground">{t("noLogin")}</p>
            {State ? <State {...props} invitation={invitation} canInvite={canInvite} /> : canInvite && <NotInvited {...props} />}
        </section>
    );
}

/** Why the Person can't be invited now; null when they can. */
function useRefusal({ email, active }: PersonView) {
    const t = useTranslations("People");
    return !email ? t("inviteNeedsEmail") : !active ? t("inviteNeedsActive") : null;
}

function useSendInvitation({ churchId, person }: PersonProps) {
    const t = useTranslations("People");
    const call = useServerAction();
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const send = (asChurchAdministrator: boolean) =>
        startTransition(async () => {
            const result = await call(sendInvitationAction, churchId, person.id, { asChurchAdministrator });
            if (!result.ok) return void toastFailure(result);
            toast.success(t("invitationSent", { email: person.email ?? "" }));
            router.refresh();
        });
    return { pending, send };
}

/** Nobody invited them yet: to a login, optionally as Church administrator. */
function NotInvited(props: PersonProps) {
    const t = useTranslations("People");
    const { pending, send } = useSendInvitation(props);
    const [asAdministrator, setAsAdministrator] = useState(false);
    const refusal = useRefusal(props.person);
    if (refusal) return <p className="text-muted-foreground">{refusal}</p>;
    return (
        <>
            <p className="text-muted-foreground">{t("inviteExplanation")}</p>
            <div className="flex items-center gap-2">
                {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                <Checkbox
                    id="invite-as-administrator"
                    aria-labelledby="invite-as-administrator-label"
                    checked={asAdministrator}
                    onCheckedChange={(checked) => setAsAdministrator(checked === true)}
                />
                <Label id="invite-as-administrator-label" htmlFor="invite-as-administrator" className="font-normal">
                    {t("inviteAsAdministrator")}
                </Label>
            </div>
            <PendingButton pending={pending} onClick={() => send(asAdministrator)}>
                {t("invite")}
            </PendingButton>
        </>
    );
}

/** Brought by a Church import, with no link of its own yet. */
function UnsentInvitation(props: StateProps) {
    const t = useTranslations("People");
    return (
        <>
            <InvitationFacts invitation={props.invitation} />
            {props.canInvite && (
                <InvitationActions {...props} explanation={t("unsentExplanation")} sendLabel={t("sendInvitation")}>
                    <CancelInvitation {...props} />
                </InvitationActions>
            )}
        </>
    );
}

/** On its way or read: resent, which replaces its link, or cancelled. */
function PendingInvitation(props: StateProps) {
    const t = useTranslations("People");
    return (
        <>
            <InvitationFacts invitation={props.invitation} endLabel={t("invitationExpiresAt")} />
            {props.canInvite && (
                <InvitationActions {...props} explanation={t("resendExplanation")} sendLabel={t("resendInvitation")}>
                    <CancelInvitation {...props} />
                </InvitationActions>
            )}
        </>
    );
}

function ExpiredInvitation(props: StateProps) {
    const t = useTranslations("People");
    return (
        <>
            <InvitationFacts invitation={props.invitation} endLabel={t("invitationExpiredAt")} />
            {props.canInvite && <InvitationActions {...props} explanation={t("resendExplanation")} sendLabel={t("resendInvitation")} />}
        </>
    );
}

function DeclinedInvitation(props: StateProps) {
    const t = useTranslations("People");
    return (
        <>
            <InvitationFacts invitation={props.invitation} />
            {props.canInvite && <InvitationActions {...props} explanation={t("resendExplanation")} sendLabel={t("resendInvitation")} />}
        </>
    );
}

const SENT_STATES = { pending: PendingInvitation, expired: ExpiredInvitation, declined: DeclinedInvitation };

/** The state and dates; `endLabel` names the end of the link's life, where it still matters. */
function InvitationFacts({ invitation, endLabel }: { invitation: InvitationView; endLabel?: string }) {
    const t = useTranslations("People");
    const format = useFormatter();
    const facts = [
        { label: t("invitation"), value: t(invitationText(invitation).state) },
        { label: t("invitationSentAt"), value: invitation.sentAt && format.dateTime(new Date(invitation.sentAt), "tableTime") },
        {
            label: endLabel,
            value: endLabel && invitation.expiresAt && format.dateTime(new Date(invitation.expiresAt), "tableTime"),
        },
    ];
    return (
        <>
            <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5">
                {facts.map(
                    ({ label, value }, index) =>
                        value && (
                            <div key={index} className="contents">
                                <dt className="text-muted-foreground">{label}</dt>
                                <dd>{value}</dd>
                            </div>
                        ),
                )}
            </dl>
            {invitation.asChurchAdministrator && <p className="text-muted-foreground">{t("invitationAsAdministrator")}</p>}
        </>
    );
}

/** What sending does, or why it can't be done now, the button and, as `children`, what else the state allows. */
function InvitationActions({
    explanation,
    sendLabel,
    children,
    ...props
}: StateProps & { explanation: string; sendLabel: string; children?: ReactNode }) {
    const { pending, send } = useSendInvitation(props);
    const refusal = useRefusal(props.person);
    return (
        <>
            <p className="text-muted-foreground">{refusal ?? explanation}</p>
            <div className="flex flex-wrap gap-2">
                {!refusal && (
                    <PendingButton pending={pending} onClick={() => send(props.invitation.asChurchAdministrator)}>
                        {sendLabel}
                    </PendingButton>
                )}
                {children}
            </div>
        </>
    );
}

function CancelInvitation({ churchId, person }: PersonProps) {
    const t = useTranslations("People");
    const call = useServerAction();
    const router = useRouter();
    const [asking, setAsking] = useState(false);
    const cancel = async () => {
        const result = await call(cancelInvitationAction, churchId, person.id);
        if (!result.ok) return result;
        toast.success(t("invitationCancelled", { name: person.name }));
        router.refresh();
        return result;
    };
    return (
        <>
            <Button variant="outline" onClick={() => setAsking(true)}>
                {t("cancelInvitation")}
            </Button>
            <ConfirmDialog
                open={asking}
                onOpenChange={setAsking}
                title={t("cancelInvitationTitle", { name: person.name })}
                description={t("cancelInvitationDescription")}
                confirmLabel={t("cancelInvitation")}
                destructive
                onConfirm={cancel}
            />
        </>
    );
}
