import { Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChurchBudget, ChurchRetention, ChurchSafeguards, IdentityForm } from "@/components/assistant-settings";
import { AdministratorKnowledge } from "@/components/assistant/administrator-knowledge";
import { ConfirmationPolicies } from "@/components/assistant/confirmation-policies";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { AssistantGroups } from "@/components/assistant/assistant-groups";
import { getChurchAssistant, listGroups } from "@/features/assistant/service";
import { listMinistries } from "@/features/ministries/service";
import { withMessages } from "@/i18n/area-messages";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../current-church";
import { ChurchKnowledge } from "../knowledge/church-knowledge";
import { type SearchParams, withVersion } from "../knowledge/sources";

export async function generateMetadata() {
    return { title: (await getTranslations("Assistant"))("churchTitle") };
}
async function Page({ params, searchParams }: { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> }) {
    const context = await currentChurch((await params).church);
    if (!can(context, "church:administer")) notFound();
    const t = await getTranslations("Assistant");
    const usage = await getTranslations("AssistantUsage");
    // Each service checks the access again: none waits for another
    const [assistant, groups, ministryPage] = await Promise.all([
        getChurchAssistant(context),
        listGroups(context, { page: 1, pageSize: 100 }),
        listMinistries(context, { page: 1, pageSize: 100 }),
    ]);
    const { instanceEnabled, instanceSafeguards, instanceBudget, instanceRetention, currency, month } = assistant;
    const { enabled, knowledge, name, greeting, tone, instructions, information, support } = assistant;
    const version = assistant.updatedAt.toISOString();
    // One list for the sources and the groups: the browser receives the same object once
    const ministries = ministryPage.data.map((ministry) => ({ id: ministry.id, name: ministry.name }));
    const format = await getFormatter();
    return (
        <>
            <div className="space-y-4">
                <h1 className="type-title">{t("churchTitle")}</h1>
                <p>{t("rules")}</p>
                <IdentityForm
                    churchId={context.church.id}
                    initial={{ enabled, knowledge, name, greeting, tone, instructions, information, support }}
                    version={version}
                    knowledgeStatus={assistant.knowledgeStatus}
                    instanceEnabled={instanceEnabled}
                />
                {knowledge && (
                    <Suspense fallback={<Skeleton className="h-96 max-w-4xl" />}>
                        <ChurchKnowledge
                            context={context}
                            searchParams={searchParams}
                            ministries={ministries}
                            Screen={AdministratorKnowledge}
                        />
                    </Suspense>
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
                                {usage("suspendedUntil", { date: format.dateTime(new Date(month.suspendedUntil), "text") })}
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
                <ChurchBudget churchId={context.church.id} values={assistant.budget} instance={instanceBudget} version={version} />
                <ConfirmationPolicies
                    churchId={context.church.id}
                    policies={assistant.policies}
                    minutes={assistant.confirmationMinutes}
                    version={version}
                />
                <ChurchRetention churchId={context.church.id} values={assistant.retention} instance={instanceRetention} version={version} />
                <AssistantGroups
                    churchId={context.church.id}
                    available={groups.available}
                    groups={groups.data.map(withVersion)}
                    ministries={ministries}
                />
                <ChurchSafeguards
                    churchId={context.church.id}
                    values={assistant.safeguards}
                    instance={instanceSafeguards}
                    version={version}
                />
            </div>
            <WelcomePhrase subject="administration" />
        </>
    );
}

export default withMessages("(app)/[church]/assistant/page", Page);
