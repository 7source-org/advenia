import { stopRemindersToken } from "@/features/notifications/stop-token";

// Prints the "stop reminders" token of a Person, as their reminders carry it, so a spec opens the page without waiting
// for a reminder to fall due.
const [, , personId] = process.argv;
if (!personId) throw new Error("A test Person id is required");
process.stdout.write(stopRemindersToken(personId));
