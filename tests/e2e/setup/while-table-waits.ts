import { spawn } from "node:child_process";
import { once } from "node:events";

/** Runs `act` while nothing can read `table`, for two seconds at least and four at most. */
export async function whileTableWaits(table: "unavailability" | "assistantInstance", act: () => Promise<void>) {
    const script = ["--env-file-if-exists=.env", "--import", "tsx", "tests/e2e/setup/hold-table.ts", table];
    const holder = spawn(process.execPath, script, { stdio: ["pipe", "pipe", "inherit"] });
    const exited = once(holder, "exit");
    try {
        await once(holder.stdout, "data");
        await act();
    } finally {
        holder.stdin.end();
        await exited;
    }
}
