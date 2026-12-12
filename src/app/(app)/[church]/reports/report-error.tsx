/** A refusal the person can fix (the period, a Ministry, too many Reports), in place of the Report. */
export function ReportError({ message }: { message: string }) {
    return (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
            {message}
        </p>
    );
}
