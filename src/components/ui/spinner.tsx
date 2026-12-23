import { Loader2Icon } from "lucide-react";
import { cn } from "cn";

/** Something is working; still for who asked for reduced motion. The text beside it says what, so it is decorative. */
function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
    return (
        <Loader2Icon
            aria-hidden="true"
            data-slot="spinner"
            className={cn("size-4 animate-spin motion-reduce:animate-none", className)}
            {...props}
        />
    );
}

export { Spinner };
