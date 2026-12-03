"use server";
import { z } from "zod";
import { confirmStopReminders } from "@/features/stop-reminders/service";
import { runAction } from "@/lib/action";

/** Turns reminders off from a "stop reminders" link; the token is the proof, nobody needs to be signed in. */
export async function confirmStopRemindersAction(token: string) {
    return runAction(async () => confirmStopReminders(null, z.string().min(1).max(200).parse(token)));
}
