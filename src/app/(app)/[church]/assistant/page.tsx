import { Knowledge } from "@/components/assistant/knowledge";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChurchBudget, ChurchRetention, ChurchSafeguards, IdentityForm } from "@/components/assistant-settings";
import { ConfirmationPolicies } from "@/components/assistant/confirmation-policies";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { AssistantGroups } from "@/components/assistant/assistant-groups";
import { getChurchAssistant, getKnowledgeUsage, listDelegates, listGroups } from "@/features/assistant/service";
import { listMinistries } from "@/features/ministries/service";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { knowledgeLists, withVersion } from "../knowledge/sources";

export async function generateMetadata() {
    return { title: (await getTranslations("Assistant"))("churchTitle") };
}
export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ church: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:administer")) notFound();
    const t = await getTranslations("Assistant");
    const usage = await getTranslations("AssistantUsage");
    const {
        updatedAt,
        instanceEnabled,
        knowledgeStatus,
        instanceSafeguards,
        instanceBudget,
        instanceRetention,
        currency,
        month,
        policies,
        confirmationMinutes,
        retention,
        ...identity
    } = await getChurchAssistant(context);
    const [groups, ministries] = await Promise.all([
        listGroups(context, { page: 1, pageSize: 100 }),
        listMinistries(context, { page: 1, pageSize: 100 }),
    ]);
    const initial = { ...identity, policies, confirmationMinutes, retention };
    const knowledge = identity.knowledge
        ? await Promise.all([
              knowledgeLists(context, await searchParams),
              listDelegates(context, { page: 1, pageSize: 100 }),
              getKnowledgeUsage(context),
          ])
        : null;
    const format = await getFormatter();
    return (
        <>
            <div className="space-y-4">
                <h1 className="type-title">{t("churchTitle")}</h1>
                <p>{t("rules")}</p>
                <IdentityForm
                    key={+updatedAt}
                    churchId={context.church.id}
                    initial={initial}
                    version={updatedAt.toISOString()}
                    knowledgeStatus={knowledgeStatus}
                    instanceEnabled={instanceEnabled}
                />
                {knowledge && (
                    <Knowledge
                        churchId={context.church.id}
                        {...knowledge[0]}
                        delegates={knowledge[1].data.map(withVersion)}
                        usage={knowledge[2]}
                        ministries={ministries.data.map((ministry) => ({ id: ministry.id, name: ministry.name }))}
                    />
                )}
                <Card className="max-w-2xl">
                    <CardHeader>
                        <CardTitle role="heading" aria-level={2}>
                            {usage("thisMonth")}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        <p>
                            {usage("monthFigures", {
                                tokens: format.number(month.tokens),
                                cost: format.number(month.cost, { style: "currency", currency }),
                            })}
                        </p>
                        {month.incomplete && <p>{usage("incompleteNotice")}</p>}
                        {month.suspendedUntil && (
                            <p role="status" className="font-medium">
                                {usage("suspendedUntil", { date: format.dateTime(new Date(month.suspendedUntil), { dateStyle: "long" }) })}
                            </p>
                        )}
                        <Link
                            href={`/${context.church.slug}/assistant/usage`}
                            prefetch={false}
                            className={buttonVariants({ variant: "outline" })}>
                            {usage("viewReport")}
                        </Link>
                    </CardContent>
                </Card>
                <ChurchBudget
                    key={"budget" + +updatedAt}
                    churchId={context.church.id}
                    values={initial.budget}
                    instance={instanceBudget}
                    version={updatedAt.toISOString()}
                />
                <ConfirmationPolicies
                    key={"policies" + +updatedAt}
                    churchId={context.church.id}
                    policies={policies}
                    minutes={confirmationMinutes}
                    version={updatedAt.toISOString()}
                />
                <ChurchRetention
                    key={"retention" + +updatedAt}
                    churchId={context.church.id}
                    values={retention}
                    instance={instanceRetention}
                    version={updatedAt.toISOString()}
                />
                <AssistantGroups
                    churchId={context.church.id}
                    available={groups.available}
                    groups={groups.data.map((group) => ({ ...group, updatedAt: group.updatedAt.toISOString() }))}
                    ministries={ministries.data.map((ministry) => ({ id: ministry.id, name: ministry.name }))}
                />
                <ChurchSafeguards
                    key={"safeguards" + +updatedAt}
                    churchId={context.church.id}
                    values={initial.safeguards}
                    instance={instanceSafeguards}
                    version={updatedAt.toISOString()}
                />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}
