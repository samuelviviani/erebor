import { CircleAlert, TriangleAlert, X } from "lucide-react";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { needsAttention, sameProblem, useNotes } from "./Alerts";
import { useAgo } from "./fleet";
import { cx } from "./ui";

/** Shown at once; the rest is in the bell. */
const MAX = 3;

/**
 * What needs the user now, under the page: one line per problem, gone once dismissed or
 * solved. Nothing to act on, nothing on screen: the whole list is behind the bell.
 */
export function Attention() {
  const t = useT();
  const ago = useAgo();
  const notes = useNotes();
  const hideNote = useApp((s) => s.hideNote);
  const urgent = needsAttention(notes, Date.now() / 1000).slice(0, MAX);
  if (!urgent.length) return null;
  return (
    <section aria-label={t("attention.title")} className="shrink-0 border-t border-line">
      <ul className="mx-auto max-w-[1240px] py-2 pr-5 pl-7">
        {urgent.map((n) => {
          const bad = n.level === "error";
          const Icon = bad ? CircleAlert : TriangleAlert;
          return (
            <li key={n.id} className="pop-in flex min-h-10 items-center gap-3 pl-3">
              <Icon
                className={cx("size-[18px] shrink-0", bad ? "text-danger" : "text-warn")}
                strokeWidth={1.9}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate" title={n.text}>
                <span className="font-semibold">{n.source}</span>{" "}
                <span className="text-muted">{n.text}</span>
              </span>
              <span className="shrink-0 text-sm text-faint">{ago(n.ts)}</span>
              <button
                type="button"
                aria-label={`${t("attention.dismiss")}: ${n.source}, ${n.text}`}
                // Its repeats go with it, or the next one would take its place.
                onClick={() =>
                  notes.filter((x) => sameProblem(x, n)).forEach((x) => hideNote(x.id))
                }
                className="press grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
