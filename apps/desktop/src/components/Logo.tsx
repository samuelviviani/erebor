import { useId, type CSSProperties } from "react";
import { cx } from "./ui";

/* The shapes of brand/logo.py, which draws the icons and the brand SVGs: change them together. */
const MOUNTAIN = "M50 806 L312 451 L420 590 L560 414 L830 806Z";
const CRACK = "M568 406 L508 546 L592 622 L532 756";
const SPARKS = ["M742 358 L800 304", "M776 458 L854 442"];
const PICK = "translate(468 138) rotate(52) scale(.92)";
const HANDLE = "M0 -10 V560";
const HEAD = "M-330 150 Q-190 -62 0 -62 Q190 -62 330 150 Q170 48 0 48 Q-170 48 -330 150Z";
const COLLAR = { x: -58, y: -86, width: 116, height: 152, rx: 26 };
const ALL = { x: -500, y: -500, width: 2000, height: 2000 };

const SVG = {
  viewBox: "0 -36 880 880",
  fill: "none",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** Erebor's mark in the text's colour. Its gaps are holes: it sits on any background. */
export function Logo({ className }: { className?: string }) {
  const id = useId();
  const hole = { fill: "#000", stroke: "#000" };
  return (
    <svg {...SVG} className={cx("text-fg", className)}>
      <mask id={`${id}m`} maskUnits="userSpaceOnUse" {...ALL}>
        <rect {...ALL} fill="#fff" />
        <path d={CRACK} stroke="#000" strokeWidth={36} />
        <path d={HEAD} transform={PICK} {...hole} strokeWidth={44} />
      </mask>
      <mask id={`${id}h`} maskUnits="userSpaceOnUse" {...ALL}>
        <rect {...ALL} fill="#fff" />
        <path d={HEAD} {...hole} strokeWidth={44} />
      </mask>
      <mask id={`${id}c`} maskUnits="userSpaceOnUse" {...ALL}>
        <rect {...ALL} fill="#fff" />
        <rect {...COLLAR} {...hole} strokeWidth={20} />
      </mask>
      <g fill="currentColor" stroke="currentColor">
        <path d={MOUNTAIN} strokeWidth={56} mask={`url(#${id}m)`} />
        <path d={SPARKS.join(" ")} strokeWidth={38} />
        <g transform={PICK}>
          <g mask={`url(#${id}h)`}>
            <path d={HANDLE} strokeWidth={66} />
          </g>
          <g mask={`url(#${id}c)`}>
            <path d={HEAD} strokeWidth={18} />
          </g>
          <rect {...COLLAR} stroke="none" />
        </g>
      </g>
    </svg>
  );
}

/** Where each chip of rock lands from the blow, its size, its spin. */
const CHIPS = [
  [-250, 40, 30, -200],
  [-150, -90, 22, 160],
  [60, -170, 26, 220],
  [190, -120, 20, -180],
  [280, 10, 32, 240],
  [130, -30, 16, 140],
] as const;

/**
 * The mark at work (`.mine-*` in index.css): the pickaxe swings, each blow shakes the
 * mountain, throws sparks and chips and opens the crack further; after the third it starts
 * over. Still, it is the logo. Moving parts can't be masked, so the gaps are painted with
 * the background: only on `bg-bg`.
 */
export function MiningLogo({ className }: { className?: string }) {
  return (
    <svg {...SVG} className={cx("mine overflow-visible text-fg", className)}>
      <g fill="currentColor" stroke="currentColor">
        <g className="mine-rock">
          <path d={MOUNTAIN} strokeWidth={56} />
          <path
            d={CRACK}
            className="mine-crack"
            pathLength={1}
            fill="none"
            stroke="var(--bg)"
            strokeWidth={36}
          />
        </g>
        {SPARKS.map((d) => (
          <path key={d} d={d} className="mine-spark" pathLength={1} strokeWidth={38} />
        ))}
        <g transform="translate(546 462)" stroke="none">
          {CHIPS.map(([x, y, size, spin]) => (
            <rect
              key={x}
              className="mine-chip"
              x={-size / 2}
              y={-size / 2}
              width={size}
              height={size}
              rx={5}
              style={{ "--x": `${x}px`, "--y": `${y}px`, "--spin": `${spin}deg` } as CSSProperties}
            />
          ))}
        </g>
        <g transform={PICK}>
          <g className="mine-pick">
            <path d={HANDLE} strokeWidth={66} />
            <path d={HEAD} stroke="var(--bg)" strokeWidth={44} />
            <path d={HEAD} strokeWidth={18} />
            <rect {...COLLAR} stroke="var(--bg)" strokeWidth={20} />
          </g>
        </g>
      </g>
    </svg>
  );
}
