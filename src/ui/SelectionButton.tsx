import { useEffect, useState } from "react";
import { useI18n } from "./useI18n";
import { logger } from "@/src/lib/logger";

// Space kept free past the button's anchor so it never renders off screen:
// roughly its rendered size plus a margin.
const EDGE_PX = 8;
const BUTTON_ROOM_X = 120;
const BUTTON_ROOM_Y = 40;

// "p < div.markdown < article[data-turn] < main" — enough of the ancestor
// chain to spot which container a site renamed.
function describeAncestors(node: Node | null): string {
  const parts: string[] = [];
  let el = node instanceof Element ? node : (node?.parentElement ?? null);
  while (el && el !== document.body && parts.length < 8) {
    const classes = [...el.classList].slice(0, 2).map((c) => `.${c}`);
    const id = el.id ? `#${el.id}` : "";
    parts.push(`${el.tagName.toLowerCase()}${id}${classes.join("")}`);
    el = el.parentElement;
  }
  return parts.join(" < ");
}

interface Props {
  onCapture: (text: string) => void;
  isWithinChat: (node: Node | null) => boolean;
}

interface Pos {
  text: string;
  x: number;
  y: number;
}

export function SelectionButton({ onCapture, isWithinChat }: Props) {
  const [pos, setPos] = useState<Pos | null>(null);
  const { t } = useI18n();

  useEffect(() => {
    const update = (event: Event) => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      if (!sel || sel.rangeCount === 0 || text === "") {
        setPos(null);
        return;
      }
      const range = sel.getRangeAt(0);
      // Only offer capture for selections inside a chat message — not the input
      // box, sidebar, or our own UI.
      //
      // A double-click-then-drag selects by *word*. On a message's final
      // paragraph, word granularity has no next word left inside the message, so
      // the focus snaps to the next word in document order (an action-toolbar
      // button, the following message, …). That lifts commonAncestorContainer
      // ABOVE the message container and the check below would reject it — even
      // though the selection is anchored firmly in the chat text. So also accept
      // it when the anchor (where the selection began) sits within chat.
      if (
        !isWithinChat(range.commonAncestorContainer) &&
        !isWithinChat(sel.anchorNode)
      ) {
        // Once per drag (not on every selectionchange): when a site redesign
        // breaks the adapter's selectors, this is the line that shows which
        // elements the selection actually landed in.
        if (event.type === "mouseup") {
          logger.info(
            "selection is outside the chat area, capture button hidden:",
            describeAncestors(sel.anchorNode),
          );
        }
        setPos(null);
        return;
      }
      // Some environments (e.g. jsdom) don't implement Range.getBoundingClientRect
      // at all. Real browsers do; fall back to a zero rect so positioning simply
      // degrades instead of throwing.
      const rect =
        typeof range.getBoundingClientRect === "function"
          ? range.getBoundingClientRect()
          : { right: 0, bottom: 0 };
      // A drag that runs past the end of a message extends the selection
      // through everything below it, so the range's bottom can sit beyond the
      // viewport — keep the button on screen.
      const x = Math.max(
        EDGE_PX,
        Math.min(rect.right, window.innerWidth - BUTTON_ROOM_X),
      );
      const y = Math.max(
        EDGE_PX,
        Math.min(rect.bottom + 4, window.innerHeight - BUTTON_ROOM_Y),
      );
      setPos({ text, x, y });
    };
    document.addEventListener("mouseup", update);
    document.addEventListener("selectionchange", update);
    return () => {
      document.removeEventListener("mouseup", update);
      document.removeEventListener("selectionchange", update);
    };
  }, [isWithinChat]);

  if (!pos) return null;

  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onCapture(pos.text);
        window.getSelection()?.removeAllRanges();
        setPos(null);
      }}
      style={{
        position: "fixed",
        left: pos.x,
        top: pos.y,
        zIndex: 2147483647,
      }}
      className="rounded-full bg-qd-accent px-2.5 py-1 text-xs text-white shadow-md"
    >
      {t.capture}
    </button>
  );
}
