"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type CreateSwapInput, createSwapSchema, swapChurchParams, swapOptionsQuery, swapParams } from "@/features/swaps/schemas";
import { acceptSwap, createSwap, getSwapOptions, refuseSwap, withdrawSwap } from "@/features/swaps/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

function refreshSwaps(slug: string) {
    revalidatePath(`/${slug}`);
    revalidatePath(`/${slug}/swaps`);
    revalidatePath(`/${slug}/schedules`);
}

export async function loadSwapOptionsAction(churchId: string, assignmentId: string) {
    return runAction(async () => {
        const { id } = swapChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        return getSwapOptions(context, swapOptionsQuery.parse({ assignmentId }));
    });
}

export async function createSwapAction(churchId: string, input: CreateSwapInput) {
    return runAction(async () => {
        const { id } = swapChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const parsed = createSwapSchema(await getTranslations("Validation")).parse(input);
        const created = await createSwap(context, parsed);
        refreshSwaps(context.church.slug);
        return created;
    });
}

export async function acceptSwapAction(churchId: string, swapId: string) {
    return runAction(async () => {
        const { id, swapId: parsedSwapId } = swapParams.parse({ id: churchId, swapId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const updated = await acceptSwap(context, parsedSwapId);
        refreshSwaps(context.church.slug);
        return updated;
    });
}

export async function refuseSwapAction(churchId: string, swapId: string) {
    return runAction(async () => {
        const { id, swapId: parsedSwapId } = swapParams.parse({ id: churchId, swapId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const updated = await refuseSwap(context, parsedSwapId);
        refreshSwaps(context.church.slug);
        return updated;
    });
}

export async function withdrawSwapAction(churchId: string, swapId: string) {
    return runAction(async () => {
        const { id, swapId: parsedSwapId } = swapParams.parse({ id: churchId, swapId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const updated = await withdrawSwap(context, parsedSwapId);
        refreshSwaps(context.church.slug);
        return updated;
    });
}
