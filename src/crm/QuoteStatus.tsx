import { useState } from "react";
import { Mail } from "lucide-react";
import { gmail } from "./deskModel";
import { openLink, type Notify } from "./DeskParts";
import { date, ended, labels, type Item, type useQuoteFollow } from "./QuoteFollow";

type Feed = ReturnType<typeof useQuoteFollow>;
/** Quote emails that need the person: a reply to write, a follow-up to approve, or a check. */
export const needsYou = (r: Item) => ["waiting", "review", "check", "duplicate", "claimed"].includes(r.state);

/** The automatic quote email for one client, shown on its card. */
export function QuoteStatus({ row, name, feed, notify }: { row: Item; name: string; feed: Feed; notify: Notify }) {
  const [preview, setPreview] = useState(false);
  const q = feed.queue;
  const fresh = !!q?.checked && Date.now() - Date.parse(q.checked) < 1_200_000;
  const done = ended.includes(row.state);
  const draft = gmail(row.email, "draft", name || "there", row.callback);
  const when = row.sent ? "Sent " + date(row.sent)
    : ["waiting", "approved", "scheduled", "review"].includes(row.state) ? (row.state === "waiting" ? "Reply by " : "Follow-up due ") + date(row.due)
    : "";
  return <section className="cr-quote" data-attention={needsYou(row) || undefined} aria-label="Quote email">
    <Mail aria-hidden="true" />
    <span className="cr-quote-text"><b>Quote email · {labels[row.state] || "Paused"}</b>
      <small>{[when && when + " ET", feed.error].filter(Boolean).join(" · ") || (done ? "Finished" : "")}</small></span>
    <span className="cr-quote-actions">
      {row.state === "waiting" && draft && <button type="button" className="btn-primary" onClick={() => void openLink(draft, notify)}>Reply</button>}
      {row.state === "review" && <>
        <button type="button" className="cr-link" onClick={() => setPreview(!preview)} aria-expanded={preview}>{preview ? "Hide email" : "See email"}</button>
        <button type="button" className="btn-primary" disabled={feed.busy || !!feed.error || !fresh || !q?.active}
          title={!fresh ? "Waiting for the cloud to check in" : !q?.active ? "Sending is paused" : undefined}
          onClick={() => void feed.act(row.id, "approve")}>Send follow-up</button>
      </>}
      {!done && row.state !== "claimed" && <button type="button" className="btn-secondary" disabled={feed.busy} onClick={() => void feed.act(row.id, "stop")}>
        {row.state === "review" ? "Skip" : "Stop"}</button>}
    </span>
    {preview && <blockquote>Hi there,<br /><br />Just checking in to see if you had any questions about your website project.
      I’d be happy to talk through your ideas whenever you’re ready.<br /><br />North Frontier Studio</blockquote>}
  </section>;
}
