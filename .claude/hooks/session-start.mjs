// SessionStart hook: prepares the shell of the Bash tool and the mark format.mjs counts from.
import { appendFileSync } from "node:fs";
import { readMark, writeMark } from "./mark.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { session_id: session } = JSON.parse(input || "{}");

// zsh cancels a whole command when a pattern matches no file (`grep --include=*.md`): pass it on as written, as bash does
if (process.env.CLAUDE_ENV_FILE) {
    appendFileSync(process.env.CLAUDE_ENV_FILE, 'if [ -n "$ZSH_VERSION" ]; then setopt NO_NOMATCH; fi\n');
}
// Also runs on resume and after a compaction: keep the mark of a session under way
if (!readMark(session)) writeMark(session);
