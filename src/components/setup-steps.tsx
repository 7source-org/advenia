import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type SetupStep = {
    id: string;
    title: string;
    /** One or two sentences on why the step matters, after the `whyLabel` */
    why: string;
    /** done: finished; next: still to do (the first of them is the current step); later: waits for an earlier one */
    status: "done" | "next" | "later";
    /** What the step's state reads to a screen reader and beside its title ("Done", "Next") */
    statusLabel?: string;
    /** The step's button or link */
    action?: React.ReactNode;
};

type SetupStepsProps = {
    steps: readonly SetupStep[];
    /** "Why?" in the reader's language */
    whyLabel: string;
    className?: string;
};

/**
 * A short ordered list of steps to set something up (the Church's privacy, first), each with its "Why?" and its action.
 * Its states come from the data, never from the order: a later feature may add a step.
 */
export function SetupSteps({ steps, whyLabel, className }: SetupStepsProps) {
    const current = steps.find(({ status }) => status !== "done")?.id;
    return (
        <ol className={cn("flex flex-col gap-4", className)}>
            {steps.map((step, index) => (
                <li key={step.id} className="flex gap-3" aria-current={step.id === current ? "step" : undefined}>
                    <span
                        aria-hidden
                        className={cn(
                            "flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-medium",
                            step.status === "done" && "border-primary bg-primary text-primary-foreground",
                            step.status === "next" && "border-primary text-primary",
                            step.status === "later" && "text-muted-foreground",
                        )}>
                        {step.status === "done" ? <CheckIcon className="size-4" /> : index + 1}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex flex-col gap-1">
                            <p className={cn("font-medium", step.status === "later" && "text-muted-foreground")}>
                                {step.title}
                                {step.statusLabel && (
                                    <span className="text-muted-foreground ms-2 text-sm font-normal">{step.statusLabel}</span>
                                )}
                            </p>
                            <p className="text-muted-foreground text-sm">
                                <span className="text-foreground font-medium">{whyLabel}</span> {step.why}
                            </p>
                        </div>
                        {step.action && <div>{step.action}</div>}
                    </div>
                </li>
            ))}
        </ol>
    );
}
