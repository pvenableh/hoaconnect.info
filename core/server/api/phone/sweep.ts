/**
 * The phone line's sweep (docs/spec-phone-line.md §11.5) — Vercel Cron, every
 * 15 minutes.
 *
 *   ?dry=1   count what would happen, write nothing, call Twilio for nothing
 *            (not recorded as a run)
 *
 * Releases numbers held over 30 days after the add-on went off, brings the
 * line and the Twilio account in step with the add-on, settles purchases
 * Twilio never confirmed, refreshes the month's spend, and delivers late
 * voicemails: sweepPhone in core/server/utils/phone-sweep.ts.
 *
 * `sweep.ts`, not `sweep.post.ts`: Vercel Cron issues GET (see cron-auth.ts).
 * Gate: CRON_SECRET, or an App Admin's session (via cronJobHandler).
 */
import { cronJobHandler } from "../../utils/job-heartbeat";
import { sweepPhone, type PhoneSweep } from "#core/server/utils/phone-sweep";

const isDry = (event: Parameters<typeof getQuery>[0]) => {
  const q = getQuery(event);
  return q.dry === "1" || q.dry === "true";
};

export default cronJobHandler<PhoneSweep>(
  "phone-sweep",
  {
    isDry,
    summarize: ({ dry: _dry, ...counts }) => counts,
  },
  async (event) => {
    const result = await sweepPhone({ dry: isDry(event) });
    const { dry, ...counts } = result;
    if (Object.values(counts).some((n) => n)) {
      console.info(`[phone-sweep] ${dry ? "DRY " : ""}${Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
    }
    return result;
  }
);
