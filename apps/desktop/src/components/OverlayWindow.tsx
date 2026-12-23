import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { Dialog, DialogOverlay, DialogPortal } from "./shadcn/dialog";

export const ROUND =
  "press grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg disabled:opacity-35";

/** A field saves when it is left: Escape and a closing window don't leave it by themselves. */
export function blurField() {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
}

/**
 * The window a computer and the app's settings open in, over the place they were opened
 * from. `onLeave`: Escape, or a click outside (`all`); without it both close the window.
 */
export function OverlayWindow({
  children,
  onLeave,
}: {
  children: ReactNode;
  onLeave?: (all: boolean) => void;
}) {
  const setPage = useApp((s) => s.setPage);
  const place = useApp((s) => s.place);
  const leave = onLeave ?? (() => (blurField(), setPage(place)));
  return (
    <Dialog open>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onEscapeKeyDown={(e) => (e.preventDefault(), leave(false))}
          onInteractOutside={(e) => {
            e.preventDefault();
            // A toast over the window isn't outside of it.
            if (!(e.target as Element).closest?.("[data-sonner-toaster]")) leave(true);
          }}
          className="sheet-in fixed top-1/2 left-1/2 z-50 h-[min(664px,calc(100vh-40px))] w-[min(960px,calc(100vw-48px))] -translate-1/2 outline-none"
        >
          <div className="relative flex h-full flex-col overflow-hidden rounded-3xl border border-line-strong bg-surface shadow-[var(--shadow-lg)]">
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

export function CloseButton({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <button type="button" aria-label={t("close")} onClick={onClose} className={ROUND}>
      <X className="size-5" aria-hidden />
    </button>
  );
}
