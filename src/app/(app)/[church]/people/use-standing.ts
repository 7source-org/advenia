import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import type { PersonStandingInput } from "@/features/persons/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { setPersonStandingAction } from "./actions";
import type { PersonView } from "./person-view";

export type StandingProps = { churchId: string; person: PersonView };

/** Changes the Person's standing in the Church and tells how it went; a refusal (the last administrator...) is a toast. */
export function useStanding({ churchId, person }: StandingProps) {
    const t = useTranslations("People");
    const call = useServerAction();
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const run = async (input: PersonStandingInput, done: string) => {
        const result = await call(setPersonStandingAction, churchId, person.id, input, person.updatedAt);
        if (!result.ok) return result.code === "STALE_RESOURCE" ? { ...result, error: t("stale", { name: person.name }) } : result;
        toast.success(done);
        router.refresh();
        return result;
    };
    return { pending, run, startTransition };
}
