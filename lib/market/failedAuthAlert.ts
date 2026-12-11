import { clientIp } from "@/lib/account/rateLimit";
import { recordFailedDashboardAuth } from "./authAttempts";
import { sendNotification } from "./pushNotifier";

// Caller-supplied text goes into the server log and a Telegram message, so keep it short and on one line.
const clean = (text: string) => text.replace(/[^\x20-\x7e]+/g, " ").trim().slice(0, 80);

/**
 * Call when someone actually SENT a password and it was wrong -- not when a request simply had none.
 * Logs which page was asked for and by what program, so an alert can be traced afterwards. Never logs
 * the password itself.
 */
export function reportFailedDashboardAuth(headers: Headers, path: string): void {
  const ip = clientIp(headers);
  const page = clean(path);
  const program = clean(headers.get("user-agent") ?? "") || "unknown";
  console.warn(`[auth] wrong dashboard password from ${ip} on ${page} (program: ${program})`);

  if (!recordFailedDashboardAuth(ip)) return;
  void sendNotification({
    category: "risk_alert",
    title: "JUDE AI — repeated wrong dashboard password",
    body: `A wrong password was entered several times in the last few minutes.\nFrom: ${ip}\nPage: ${page}\nProgram: ${program}\nIf that wasn't you, change your dashboard password.`,
  });
}
