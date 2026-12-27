import type { CSSProperties } from "react";
import { cx } from "./ui";

/** Christmas decoration: from December 1st to Epiphany, then it goes by itself. */
export function isSnowSeason(d = new Date()) {
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
}

/** Even but irregular: the golden ratio spreads the flakes without repeating or `random`. */
const spread = (i: number, k: number) => ((i + 1) * k * 0.61803398875) % 1;

/** Cartoon snow behind the content of a `relative` box, melting before its bottom: round
 *  flakes of every size, and now and then a chubby crystal. */
export function Snowfall({ flakes = 18, className }: { flakes?: number; className?: string }) {
  if (!isSnowSeason()) return null;
  return (
    <div aria-hidden className={cx("snowfall", className)}>
      {Array.from({ length: flakes }, (_, i) => {
        const near = spread(i, 7); // 0 far (small, slow, faint) … 1 near
        const crystal = i % 10 === 4;
        const secs = crystal ? 19 : 20 - near * 9;
        return (
          <span
            key={i}
            className={crystal ? "crystal" : undefined}
            style={
              {
                left: `${spread(i, 1) * 100}%`,
                "--size": `${crystal ? 20 + near * 5 : 2.5 + near * near * 6.5}px`,
                "--drift": `${(i % 2 ? 1 : -1) * (10 + spread(i, 3) * 18)}px`,
                opacity: crystal ? 0.85 : 0.35 + near * 0.5,
                animationDuration: `${secs}s`,
                animationDelay: `${-spread(i, 5) * secs}s`,
              } as CSSProperties
            }
          >
            {crystal && (
              <svg viewBox="0 0 24 24">
                {[0, 60, 120, 180, 240, 300].map((turn) => (
                  <path
                    key={turn}
                    d="M12 12V1.5M12 6 8.8 3.6M12 6 15.2 3.6"
                    transform={`rotate(${turn} 12 12)`}
                  />
                ))}
              </svg>
            )}
          </span>
        );
      })}
    </div>
  );
}

/** Snow settled along the top edge of a rounded, `relative` box, with a few soft drips. */
export function SnowCap() {
  if (!isSnowSeason()) return null;
  return (
    <svg viewBox="0 0 200 16" preserveAspectRatio="none" aria-hidden className="snow-cap">
      <path d="M0 8C6 4 14 2.5 26 3 60 1 90 3.5 120 2 150 .8 178 2 188 4 194 5 198 6.5 200 8 198 10 194 9 190 9.5 185 10 184 13 179 13 174 13 174 9.5 168 9.5 155 9.5 150 9.3 140 9.5 134 9.6 134 15 128 15 122 15 122 9.6 116 9.5 100 9.3 85 9.6 72 9.5 66 9.5 66 12.5 61 12.5 56 12.5 56 9.5 50 9.5 38 9.3 34 9.5 30 9.6 25 9.7 24 14 19 14 14 14 14 10 10 9.6 6 9.4 2 10 0 8Z" />
    </svg>
  );
}
