/**
 * The text of a button repeated on each row of a list: its verb on screen, and after it, for screen readers, the name of the
 * row it acts on.
 *
 * @example <Button onClick={edit}><RowVerb of={category.title}>{t("edit")}</RowVerb></Button>
 */
export function RowVerb({ of, children }: { of: string; children: string }) {
    return (
        <>
            {children} <span className="sr-only">{of}</span>
        </>
    );
}
