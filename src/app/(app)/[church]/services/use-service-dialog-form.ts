import { type Control, type FieldValues, type UseFormReturn, useWatch } from "react-hook-form";
import { useDialogForm } from "@/components/form-dialog";
import { type ServiceFormValues, sameServiceForm } from "./service-plan";

/**
 * `useDialogForm` for a form with a plan, whose order says nothing. Only the answer is watched, not the values, so that typing
 * does not render the whole form.
 */
export function useServiceDialogForm<Values extends FieldValues, Output>(
    { control, formState }: UseFormReturn<Values, unknown, Output>,
    initial: ServiceFormValues,
) {
    const dirty = useWatch({
        control: control as unknown as Control<ServiceFormValues>,
        compute: (values: ServiceFormValues) => !sameServiceForm(values, initial),
    });
    return useDialogForm({ dirty, saving: formState.isSubmitting });
}
