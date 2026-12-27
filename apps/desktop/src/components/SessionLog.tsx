import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { on, type DeviceRow, type StatsReport } from "../lib/api";
import { dateTime, duration } from "../lib/format";
import { useLocale, useT } from "../lib/i18n";
import { everyVisible } from "../lib/visible";
import { ScrollArea } from "./shadcn/scroll-area";
import { Spinner } from "./shadcn/spinner";
import { Button, cx, Modal } from "./ui";

export type Session = StatsReport["sessions"][number] & { device: DeviceRow };

/** A miner's line: its time of day apart, and whether it says something went wrong. */
export function parseLine(line: string) {
  const time = /^\[(?:\d{4}-\d\d-\d\d )?(\d\d:\d\d:\d\d)(?:\.\d+)?\]\s*/.exec(line);
  const text = time ? line.slice(time[0].length) : line;
  // "0 rejected", "errors: 0": counts of nothing are good news.
  const said = text.replace(
    /\b0 (errors?|rejected|invalid)\b|\b(errors?|rejected|invalid):? 0\b/gi,
    "",
  );
  return {
    time: time?.[1] ?? "",
    text,
    problem: /\b(errors?|fail(ed|ure)?|reject(ed)?|disconnected|timeout|timed out|invalid)\b/i.test(
      said,
    ),
  };
}

/** What the miner printed in a session: as it happens for the one under way. */
export function SessionLog({
  session: s,
  why,
  onClose,
}: {
  session: Session;
  why: string;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [lines, setLines] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [only, setOnly] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const live = s.ended == null;
  useEffect(() => {
    let alive = true;
    const load = () =>
      on.sessionLog(s.device.id, s.id).then(
        (v) => alive && (setLines(v), setFailed(false)),
        () => alive && setFailed(true),
      );
    void load();
    const stop = live ? everyVisible(load, 3000) : undefined;
    return () => {
      alive = false;
      stop?.();
    };
  }, [s.device.id, s.id, live]);
  const first = useRef(true);
  useEffect(() => {
    // The scrolling element is ScrollArea's viewport, inside the root the ref holds.
    const el = box.current?.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (!el || !lines?.length) return;
    // Opens on the last lines, then follows them unless someone scrolled up to read.
    if (first.current || el.scrollHeight - el.scrollTop - el.clientHeight < 80)
      el.scrollTop = el.scrollHeight;
    first.current = false;
  }, [lines]);

  const all = (lines ?? []).map(parseLine);
  const problems = all.filter((l) => l.problem);
  const shown = only && problems.length ? problems : all;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText((lines ?? []).join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the lines stay selectable */
    }
  };
  return (
    <Modal open onClose={onClose} closeLabel={t("close")} wide="log" title={s.miner}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="num">{dateTime(s.started, locale)}</span>
        {live ? (
          <span className="flex items-center gap-2 font-medium text-fg">
            <span className="size-2 rounded-full bg-accent-solid motion-safe:animate-pulse" />
            {t("log.live")}
          </span>
        ) : (
          <span className="num">
            {duration(s.ended! - s.started)}, {why}
          </span>
        )}
        <span className="font-mono text-xs">{s.pool}</span>
      </div>
      {all.length > 0 ? (
        <>
          <ScrollArea
            ref={box}
            className="mt-5 rounded-2xl bg-bg [&>[data-slot=scroll-area-viewport]]:max-h-[52vh]"
          >
            <ol className="py-3 font-mono text-xs leading-[1.75]">
              {shown.map((l, i) => (
                <li
                  key={i}
                  className={cx("flex gap-4 px-4", l.problem ? "text-danger" : "text-fg")}
                >
                  {l.time && <time className="num shrink-0 text-faint select-none">{l.time}</time>}
                  <span className="min-w-0 break-words whitespace-pre-wrap">{l.text}</span>
                </li>
              ))}
            </ol>
          </ScrollArea>
          <div className="mt-4 flex justify-end gap-2">
            {problems.length > 0 && (
              <Button
                size="sm"
                variant={only ? "secondary" : "ghost"}
                aria-pressed={only}
                onClick={() => setOnly(!only)}
              >
                {t("log.problems", { n: problems.length })}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={copy}>
              {copied ? <Check /> : <Copy />} {t(copied ? "log.copied" : "log.copy")}
            </Button>
          </div>
        </>
      ) : (
        <div className="mt-5 grid min-h-40 place-items-center rounded-2xl bg-bg px-6 text-center">
          {failed ? (
            t("log.failed")
          ) : lines ? (
            t(live ? "log.empty" : "log.none")
          ) : (
            <Spinner className="size-5" />
          )}
        </div>
      )}
    </Modal>
  );
}
