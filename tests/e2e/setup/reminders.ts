import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Runs one of the setup scripts that reach the database or the server's secret, as the server would. */
const runScript = async (script: string, arg: string) =>
    (await execFileAsync(process.execPath, ["--env-file-if-exists=.env", "--import", "tsx", `tests/e2e/setup/${script}`, arg])).stdout;

/** Makes the Person look told about the Assignment long ago (the server runs on the real clock). */
export async function backdateNotification(assignmentId: string) {
    await runScript("backdate-notification.ts", assignmentId);
}

/** The "stop reminders" token a Person's reminders carry, to open the page without waiting for a reminder. */
export async function stopRemindersToken(personId: string) {
    return (await runScript("stop-reminders-token.ts", personId)).trim();
}
