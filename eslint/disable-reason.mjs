/** Reports each comment that turns `rule` off without a reason after `--`, with the rule's message `reason`. */
export function reportDisableWithoutReason(context, rule) {
    const disable = new RegExp(String.raw`^\s*eslint-disable(-next-line|-line)?\s[^]*\b${rule}\b`);
    for (const comment of context.sourceCode.getAllComments()) {
        if (disable.test(comment.value) && !/\s--\s+\S/.test(comment.value)) context.report({ loc: comment.loc, messageId: "reason" });
    }
}
