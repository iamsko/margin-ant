// The Routine's countdown: how long until the next thing starts, or how long is left of the
// thing happening now, with a thin bar that fills as the block goes by.
import { useEffect, useState } from "react";
import { DAY_NAMES, type Routine } from "./routineModel";
import { countdownText, routineMoment } from "./routineNow";

export function RoutineCountdown({ routine, hour24 }: { routine: Routine; hour24: boolean }) {
  // Its own clock, so only this line redraws as the minutes go by.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 5_000); return () => window.clearInterval(t); }, []);
  const m = routineMoment(routine, now, hour24);
  if (!m.now && !m.next) return <div className="rt-count" />;

  const nextDay = m.next && m.next.wait >= 60 ? (() => {
    const at = new Date(now.getTime() + m.next.wait * 60_000);
    const days = Math.round((new Date(at).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000);
    return days === 0 ? "" : days === 1 ? "tomorrow " : `${DAY_NAMES[(at.getDay() + 6) % 7]} `;
  })() : "";

  if (m.now) {
    const share = m.now.started / Math.max(1, m.now.started + m.now.left);
    return (
      <div className="rt-count" aria-live="polite">
        <i className="rt-count-dot" style={{ background: m.now.color }} />
        <div className="rt-count-main">
          <p><strong>{countdownText(m.now.left)}</strong> until you finish <b>{m.now.name}</b></p>
          <span className="rt-count-bar"><i style={{ transform: `scaleX(${share})`, background: m.now.color }} /></span>
        </div>
        <span className="rt-count-sub">ends {m.now.until}{m.next ? ` · then ${m.next.name}` : ""}</span>
      </div>
    );
  }
  return (
    <div className="rt-count" aria-live="polite">
      <i className="rt-count-dot is-free" style={{ borderColor: m.next!.color }} />
      <div className="rt-count-main">
        <p><strong>{countdownText(m.next!.wait)}</strong> until you start <b>{m.next!.name}</b></p>
      </div>
      <span className="rt-count-sub">free until {nextDay}{m.next!.at}</span>
    </div>
  );
}
