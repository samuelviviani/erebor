import { ChevronDown, CircleAlert, CircleCheck, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { on } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useUrgent, type Note } from "./Alerts";
import { useAgo } from "./fleet";
import { cx } from "./ui";

const LOOK = {
  error: [CircleAlert, "text-danger"],
  warning: [TriangleAlert, "text-warn"],
  good: [CircleCheck, "text-go"],
  info: [CircleCheck, "text-muted"],
} as const;

/** Shown at once; the others with a click. */
const MAX = 3;

/**
 * What matters now on every computer, under the page: one line per problem or good news, gone
 * once dismissed or solved. Nothing to say, nothing on screen: the whole list is behind the bell.
 */
export function Attention() {
  const t = useT();
  const ago = useAgo();
  const [all, setAll] = useState(false);
  const { urgent, dismiss } = useUrgent();
  const more = urgent.length - MAX;
  const act = (n: Note) => {
    const id = n.device ?? "local";
    if (n.action === "tune") return void on.tunePower(id).then(() => dismiss(n), toastError);
    // Its charts are under its line on Home.
    useApp.getState().openDevice(id);
    useApp.setState({ sensors: id });
  };
  if (!urgent.length) return null;
  return (
    <section aria-label={t("attention.title")} className="shrink-0 border-t border-line">
      <ul className="mx-auto max-w-[1240px] max-h-[40vh] overflow-y-auto py-2 pr-5 pl-7">
        {urgent.slice(0, all ? undefined : MAX).map((n) => {
          const [Icon, tone] = LOOK[n.level];
          return (
            <li key={n.id} className="pop-in flex min-h-10 items-center gap-3 pl-3">
              <Icon className={cx("size-[18px] shrink-0", tone)} strokeWidth={1.9} aria-hidden />
              <span className="min-w-0 flex-1 truncate" title={n.text}>
                <span className="font-semibold">{n.source}</span>{" "}
                <span className="text-muted">{n.text}</span>
              </span>
              {n.action && (
                <button
                  type="button"
                  onClick={() => act(n)}
                  className="shrink-0 text-sm font-medium text-accent hover:underline"
                >
                  {t(n.action === "tune" ? "tune.run" : "gpuCheck.open")}
                </button>
              )}
              <span className="shrink-0 text-sm text-faint">{ago(n.ts)}</span>
              <button
                type="button"
                aria-label={`${t("attention.dismiss")}: ${n.source}, ${n.text}`}
                onClick={() => dismiss(n)}
                className="press grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
        {more > 0 && (
          <li>
            <button
              type="button"
              aria-expanded={all}
              onClick={() => setAll(!all)}
              className="press flex h-9 items-center gap-1.5 rounded-full pr-4 pl-3 text-sm text-muted transition-colors hover:bg-fill hover:text-fg"
            >
              <ChevronDown
                className={cx(
                  "size-[18px] transition-transform duration-200",
                  !all && "rotate-180",
                )}
                aria-hidden
              />
              {all ? t("attention.less") : t("attention.more", { n: more })}
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
