/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

/**
 * An on-demand explanation, on hover, on focus **and** on tap.
 *
 * WHY THIS EXISTS. `title=` was carrying meaning in **84 files**. A native title
 * tooltip is mouse-only, invisible until hover, delayed about a second,
 * un-stylable, never shown on touch, and inconsistently surfaced by screen
 * readers. It is where information goes to be technically present.
 *
 * This is the replacement for the one case that genuinely wants a tooltip: a
 * definition or a caveat that some readers want and most don't. Everything else
 * belongs on the page — see docs/apps/ux.md#title-is-not-an-affordance.
 *
 * The bubble floats over the page instead of sitting in the flow: it is
 * `position: fixed`, placed from the trigger's on-screen box, so a scrolling
 * dialog body cannot clip it and it covers whatever is around the trigger
 * rather than shoving it aside. It opens above the trigger and drops below only
 * when there is no room above, centred on the trigger and held inside the
 * viewport.
 *
 * Fixed rather than portalled to `<body>`: a primitive may import only
 * presentational modules (src/lib/apps/import-policy.test.ts), because every
 * app gets what it imports, and `createPortal` would put react-dom on that list.
 *
 * Not the same thing as a chart tooltip, which positions itself from a hovered
 * data index inside an SVG plot. This one anchors to its own trigger.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** Space between the trigger and the bubble, in px. */
const GAP = 6;
/** How close the bubble may come to the viewport's edge, in px. */
const EDGE = 8;

export function InfoTooltip({
  tip,
  children,
  className,
}: {
  tip: ReactNode;
  /** The trigger. An icon, a word, a badge — whatever the tip explains. */
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);

  // Writes straight to the bubble's style rather than through state: it runs
  // on every scroll frame while open, and a re-render per frame would buy
  // nothing. The bubble mounts hidden at 0,0 so it can be measured first.
  const place = useCallback(() => {
    const wrap = wrapRef.current;
    const bubble = bubbleRef.current;
    if (!wrap || !bubble) return;
    const t = wrap.getBoundingClientRect();
    const b = bubble.getBoundingClientRect();
    // Where this bubble's fixed 0,0 actually is. The viewport's corner,
    // unless an ancestor has a transform or filter — a theme may give
    // `.mix-modal` a backdrop-filter — which makes that ancestor the box
    // `fixed` is measured from. Subtracting it keeps the maths in viewport
    // terms either way.
    const originX = b.left - (parseFloat(bubble.style.left) || 0);
    const originY = b.top - (parseFloat(bubble.style.top) || 0);
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;

    const above = t.top - GAP - b.height;
    const below = t.bottom + GAP;
    // Above unless it would run off the top; then below, unless that runs off
    // the bottom too, in which case whichever side has more room.
    const fitsBelow = below + b.height <= vh - EDGE;
    const top =
      above >= EDGE || (!fitsBelow && t.top > vh - t.bottom) ? above : below;
    const centred = t.left + t.width / 2 - b.width / 2;
    const left = Math.max(EDGE, Math.min(centred, vw - EDGE - b.width));

    bubble.style.top = `${Math.round(top - originY)}px`;
    bubble.style.left = `${Math.round(left - originX)}px`;
    bubble.style.visibility = "visible";
  }, []);

  // Before paint, so the bubble never flashes at 0,0. Re-placed on any scroll —
  // captured, because the scroll that moves the trigger is usually a dialog
  // body or `main`, not the window — and on resize.
  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    // Escape closes the bubble wherever focus is: it may have opened on hover,
    // with focus somewhere else on the page. Listened for in the capture phase
    // and stopped there, so the same key press does not also close a dialog the
    // tooltip sits in. It stays closed until the trigger is hovered, focused or
    // tapped again.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    // A tap anywhere else closes it. Touch has no mouseleave to do that, and
    // a tap on something that does not take focus does not blur the trigger.
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  return (
    <span
      ref={wrapRef}
      className={`inline-flex${className ? ` ${className}` : ""}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      // React's onFocus/onBlur have focusin/focusout semantics — they bubble — so
      // focusing the trigger inside opens the bubble without the trigger needing
      // to know about it.
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      // Tap. Not every touch browser focuses a tabIndex span when it is tapped,
      // so this is what opens it there. Opens rather than toggles: on a mouse
      // the hover has already opened it, and a click should not shut it again.
      onClick={() => setOpen(true)}
    >
      {/* tabIndex is what makes this not mouse-only. Without it a keyboard user
          has no way to reach the explanation at all. */}
      <span
        tabIndex={0}
        aria-describedby={open ? id : undefined}
        className="inline-flex rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </span>
      {open && (
        <span
          ref={bubbleRef}
          id={id}
          role="tooltip"
          // z-[90]: over a Dialog (z-50) and the widget modal (z-[60]), under
          // the offline overlays (z-[100]), which should cover everything.
          // Left-aligned text: a definition is prose, and centred prose in a
          // narrow bubble is measurably harder to scan. `w-max` with a cap,
          // so a five-word tip gets a five-word bubble.
          className="invisible fixed left-0 top-0 z-[90] block w-max max-w-64 rounded-lg border border-border bg-popover px-3 py-2 text-left text-xs font-normal leading-snug text-popover-foreground shadow-md"
        >
          {tip}
        </span>
      )}
    </span>
  );
}
