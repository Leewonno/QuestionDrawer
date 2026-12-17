import { logger } from "./logger";

export type SiteId =
  | "claude"
  | "chatgpt"
  | "kimi"
  | "gemini"
  | "deepseek"
  | "grok";

export interface SiteAdapter {
  id: SiteId;
  getInputBox(): HTMLElement | null;
  insertPrompt(text: string): boolean;
  // Whether a node lives inside an actual chat message (as opposed to the input
  // box, sidebar, settings, or our own UI). Gates the capture button.
  isWithinChat(node: Node | null): boolean;
}

// An input the user can actually type into: laid out on screen, not hidden
// from assistive tech, not read-only. Auto-growing composers often keep a
// hidden clone <textarea> for measuring height, and it can come first in the
// DOM — writing into that one changes nothing the user sees.
function isUsableInput(el: HTMLElement): boolean {
  if (el.getClientRects().length === 0) return false;
  if (el.closest('[aria-hidden="true"]')) return false;
  if (el instanceof HTMLTextAreaElement && (el.readOnly || el.disabled))
    return false;
  return true;
}

// Prefer stable selectors (role/aria/element type) over obfuscated class names.
// Returns the first usable match across all selectors; when none is usable
// (or layout isn't available, as in jsdom) falls back to the first match.
function firstMatch(selectors: string[]): HTMLElement | null {
  let fallback: HTMLElement | null = null;
  for (const sel of selectors) {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (isUsableInput(el)) return el;
      fallback ??= el;
    }
  }
  return fallback;
}

// Whitespace-insensitive, since editors re-wrap newlines into paragraphs.
function containsText(haystack: string, text: string): boolean {
  const squash = (s: string) => s.replace(/\s+/g, "");
  return squash(haystack).includes(squash(text).slice(0, 40));
}

function toElement(node: Node | null): Element | null {
  return node instanceof Element ? node : (node?.parentElement ?? null);
}

// A node counts as "within chat" when it (or an ancestor) matches one of the
// message-container selectors. Positive matching naturally excludes the input
// box and page chrome, which never sit inside a message element.
function withinAny(node: Node | null, selectors: string[]): boolean {
  const el = toElement(node);
  if (!el) return false;
  return selectors.some((sel) => el.closest(sel) !== null);
}

// Never capture from these, even inside the conversation area: the composer,
// controls, navigation and overlays.
const NOT_CHAT = [
  "textarea",
  "input",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  "form",
  "button",
  "nav",
  "aside",
  '[role="navigation"]',
  '[role="dialog"]',
  '[role="menu"]',
].join(", ");

// Message-level selectors are the first thing a site redesign breaks, and when
// they miss the capture button silently never shows. So each adapter also
// names its broader conversation area (the scrolling transcript, or <main>):
// a selection there still counts, as long as it isn't in the composer or a
// control. Message selectors stay first so the precise match wins when it can.
function withinChat(
  node: Node | null,
  messages: string[],
  areas: string[],
): boolean {
  if (withinAny(node, messages)) return true;
  const el = toElement(node);
  if (!el || el.closest(NOT_CHAT)) return false;
  return areas.some((sel) => el.closest(sel) !== null);
}

// Returns whether the text actually landed in the box, so the caller can fall
// back to the clipboard instead of reporting a silent success.
function setText(el: HTMLElement, text: string): boolean {
  el.focus();
  if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    setter?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.value === text;
  }
  // contenteditable (ProseMirror): execCommand triggers the framework's
  // input handling; select all existing content first so the insert
  // REPLACES it rather than splicing into the caret position.
  // Fall back to manual textContent + input event.
  // Guard for environments (e.g. jsdom) where execCommand is unimplemented.
  const inserted =
    typeof document.execCommand === "function" &&
    document.execCommand("selectAll", false) &&
    document.execCommand("insertText", false, text);
  // Editors such as Lexical apply execCommand's edit on a later microtask, so
  // the DOM can't be checked here — and overwriting it would double the text.
  if (inserted) return true;
  el.textContent = text;
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
  return containsText(el.textContent ?? "", text);
}

const chatgpt: SiteAdapter = {
  id: "chatgpt",
  getInputBox: () =>
    firstMatch([
      "#prompt-textarea",
      'div[contenteditable="true"]',
      'textarea[data-testid="prompt-textarea"]',
      "textarea",
    ]),
  insertPrompt(text) {
    const box = this.getInputBox();
    if (!box) {
      logger.warn("chatgpt input box not found");
      return false;
    }
    return setText(box, text);
  },
  // The thread lives in <main>; the sidebar is a <nav> outside it and the
  // composer is a <form>, both excluded by NOT_CHAT.
  isWithinChat: (node) =>
    withinChat(
      node,
      [
        "[data-message-author-role]",
        '[data-testid^="conversation-turn"]',
        "[data-message-id]",
        "[data-turn]",
        ".markdown",
      ],
      ["main", '[role="main"]', "article", '[role="article"]'],
    ),
};

const claude: SiteAdapter = {
  id: "claude",
  getInputBox: () =>
    firstMatch([
      'div[contenteditable="true"]',
      "div[enterkeyhint][contenteditable]",
      "textarea",
    ]),
  insertPrompt(text) {
    const box = this.getInputBox();
    if (!box) {
      logger.warn("claude input box not found");
      return false;
    }
    return setText(box, text);
  },
  // Claude Code on the web (claude.ai/code/session_<id>) renders its own
  // transcript: each turn is a [data-testid="transcript-row"] wrapping a
  // [data-epitaxy-entry] article. Match the rows, not the surrounding
  // epitaxy-virtual-transcript feed, so the composer never qualifies.
  isWithinChat: (node) =>
    withinAny(node, [
      '[data-testid="user-message"]',
      ".font-claude-message",
      "[data-test-render-count]",
      '[data-testid="transcript-row"]',
      "[data-epitaxy-entry]",
    ]),
};

// Kimi (Moonshot AI). Served from www.kimi.ai (moved from www.kimi.com, which
// is still matched for older links); conversation URLs are
// /chat/<id>, which the shared conversation.ts pattern already handles.
// NOTE: getInputBox and isWithinChat selectors below are best-effort and should
// be verified against the live DOM — Kimi ships an obfuscated build, so the
// generic contenteditable/textarea fallback and the class-substring matchers
// may need tightening once inspected on the real page.
const kimi: SiteAdapter = {
  id: "kimi",
  getInputBox: () =>
    firstMatch([
      'div[contenteditable="true"]',
      ".chat-input-editor",
      'textarea[data-testid="msh-chatinput"]',
      "textarea",
    ]),
  insertPrompt(text) {
    const box = this.getInputBox();
    if (!box) {
      logger.warn("kimi input box not found");
      return false;
    }
    return setText(box, text);
  },
  isWithinChat: (node) =>
    withinChat(
      node,
      [
        '[class*="segment-assistant"]',
        '[class*="segment-user"]',
        '[class*="chat-content-item"]',
        '[class*="markdown"]',
      ],
      [
        '[class*="chat-content"]',
        '[class*="chat-detail"]',
        "main",
        "article",
        '[role="article"]',
      ],
    ),
};

// Google Gemini. Served from gemini.google.com; conversation URLs are
// /app/<id>, handled by the shared conversation.ts pattern. The input is a
// Quill editor (div.ql-editor[contenteditable]) wrapped in <rich-textarea>.
// NOTE: getInputBox and isWithinChat selectors are best-effort and should be
// verified against the live DOM — Gemini ships an Angular build with its own
// custom elements (<message-content>, <user-query>), so the class-substring
// matchers may need tightening once inspected on the real page.
const gemini: SiteAdapter = {
  id: "gemini",
  getInputBox: () =>
    firstMatch([
      "rich-textarea div.ql-editor[contenteditable]",
      "div.ql-editor[contenteditable]",
      'div[contenteditable="true"]',
      "textarea",
    ]),
  insertPrompt(text) {
    const box = this.getInputBox();
    if (!box) {
      logger.warn("gemini input box not found");
      return false;
    }
    return setText(box, text);
  },
  // Gemini serves two different UIs (both verified 2026-12):
  // - signed out: Angular custom elements — every turn is a
  //   .conversation-container inside the scrolling #chat-history
  //   (<infinite-scroller>), the composer (<input-container>) outside it.
  // - signed in: a rebuilt UI with only generated atomic classes (x9f619, …)
  //   and none of the tags above. The one stable hook is semantics: each turn
  //   is an <article>, answer text in its <section>/<p>.
  // <main> is NOT a safe area — in the signed-out UI it also wraps the side nav.
  isWithinChat: (node) =>
    withinChat(
      node,
      [
        "message-content",
        "user-query",
        "model-response",
        '[class*="model-response"]',
        ".markdown",
      ],
      [
        "#chat-history",
        "infinite-scroller.chat-history",
        ".conversation-container",
        "article",
        '[role="article"]',
      ],
    ),
};

// DeepSeek. Served from chat.deepseek.com; conversation URLs are
// /a/chat/s/<id>, handled by the shared conversation.ts pattern. The input is a
// plain <textarea id="chat-input">; answers render into .ds-markdown.
// NOTE: getInputBox and isWithinChat selectors are best-effort and should be
// verified against the live DOM — DeepSeek ships an obfuscated build, so the
// class-substring matchers may need tightening once inspected on the real page.
const deepseek: SiteAdapter = {
  id: "deepseek",
  getInputBox: () =>
    firstMatch([
      "textarea#chat-input",
      'div[contenteditable="true"]',
      "textarea",
    ]),
  insertPrompt(text) {
    const box = this.getInputBox();
    if (!box) {
      logger.warn("deepseek input box not found");
      return false;
    }
    return setText(box, text);
  },
  isWithinChat: (node) =>
    withinChat(
      node,
      ['[class*="ds-markdown"]', ".ds-markdown", ".markdown"],
      ["main", '[role="main"]', "article", '[role="article"]'],
    ),
};

// Grok (xAI). Served from grok.com; conversation URLs are /c/<id>, handled by
// the shared conversation.ts pattern. The composer is a plain <textarea>;
// answers render into a markdown container.
// NOTE: getInputBox and isWithinChat selectors are best-effort and should be
// verified against the live DOM — Grok ships an obfuscated build, so the
// class-substring matchers may need tightening once inspected on the real page.
const grok: SiteAdapter = {
  id: "grok",
  // Verified on the live page (2026-12): the composer is a Tiptap/ProseMirror
  // contenteditable. A zero-height aria-hidden <textarea> sits earlier in the
  // DOM — writing there changed nothing — so the editor must come first.
  getInputBox: () =>
    firstMatch([
      '.tiptap.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]',
      "textarea",
    ]),
  insertPrompt(text) {
    const box = this.getInputBox();
    if (!box) {
      logger.warn("grok input box not found");
      return false;
    }
    return setText(box, text);
  },
  isWithinChat: (node) =>
    withinChat(
      node,
      [
        '[class*="message-bubble"]',
        '[class*="response-content"]',
        '[class*="markdown"]',
      ],
      ["main", '[role="main"]', "article", '[role="article"]'],
    ),
};

export function getActiveAdapter(
  host: string = location.hostname,
): SiteAdapter | null {
  if (host === "claude.ai" || host.endsWith(".claude.ai")) return claude;
  if (host === "chatgpt.com" || host.endsWith(".chatgpt.com")) return chatgpt;
  if (host === "kimi.com" || host.endsWith(".kimi.com")) return kimi;
  if (host === "kimi.ai" || host.endsWith(".kimi.ai")) return kimi;
  if (host === "gemini.google.com") return gemini;
  if (host === "deepseek.com" || host.endsWith(".deepseek.com"))
    return deepseek;
  if (host === "grok.com" || host.endsWith(".grok.com")) return grok;
  return null;
}
