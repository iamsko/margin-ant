// Text that looks written with a pen: every letter sits a touch differently, and every word drifts, yet it stays easy to read.
import { Fragment } from "react";
import { inkJitter } from "./model";

export function Inked({ text, seed }: { text: string; seed: string }) {
  return (
    <>
      {text.split("\n").map((line, li) => (
        <Fragment key={li}>
          {li > 0 ? "\n" : null}
          {line.split(" ").map((word, wi) => {
            const w = inkJitter(`${seed}:w${li}`, wi);
            return (
              <Fragment key={wi}>
                {wi > 0 ? " " : null}
                <span className="wb-iw" style={{ transform: `translateY(${(w.dy * 0.7).toFixed(3)}em) rotate(${(w.rot * 0.5).toFixed(2)}deg)` }}>
                  {[...word].map((ch, ci) => {
                    const j = inkJitter(`${seed}:${li}:${wi}`, ci);
                    return <span key={ci} className="wb-ic" style={{ transform: `translateY(${j.dy.toFixed(3)}em) rotate(${j.rot.toFixed(2)}deg) scale(${j.sc.toFixed(3)})` }}>{ch}</span>;
                  })}
                </span>
              </Fragment>
            );
          })}
        </Fragment>
      ))}
    </>
  );
}
