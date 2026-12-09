import { whatsAppOptOutToken } from "@/features/whatsapp/opt-out-token";

const [, , personId] = process.argv;
if (!personId) throw new Error("A test Person id is required");
process.stdout.write(whatsAppOptOutToken(personId));
