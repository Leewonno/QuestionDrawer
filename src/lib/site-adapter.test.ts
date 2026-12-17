import { describe, it, expect, beforeEach } from 'vitest';
import { getActiveAdapter } from './site-adapter';

describe('getActiveAdapter', () => {
  it('selects claude adapter on claude.ai', () => {
    expect(getActiveAdapter('claude.ai')?.id).toBe('claude');
  });
  it('selects chatgpt adapter on chatgpt.com', () => {
    expect(getActiveAdapter('chatgpt.com')?.id).toBe('chatgpt');
  });
  it('selects kimi adapter on www.kimi.com', () => {
    expect(getActiveAdapter('www.kimi.com')?.id).toBe('kimi');
  });

  it('selects kimi adapter on www.kimi.ai, where kimi moved', () => {
    expect(getActiveAdapter('www.kimi.ai')?.id).toBe('kimi');
    expect(getActiveAdapter('kimi.ai')?.id).toBe('kimi');
  });
  it('selects gemini adapter on gemini.google.com', () => {
    expect(getActiveAdapter('gemini.google.com')?.id).toBe('gemini');
  });
  it('selects deepseek adapter on chat.deepseek.com', () => {
    expect(getActiveAdapter('chat.deepseek.com')?.id).toBe('deepseek');
  });
  it('selects grok adapter on grok.com', () => {
    expect(getActiveAdapter('grok.com')?.id).toBe('grok');
  });
  it('returns null on unknown hosts', () => {
    expect(getActiveAdapter('example.com')).toBeNull();
  });
});

describe('insertPrompt', () => {
  it('skips a hidden clone textarea and writes into the visible composer', () => {
    document.body.innerHTML =
      '<textarea id="clone" aria-hidden="true" readonly tabindex="-1"></textarea>' +
      '<textarea id="composer"></textarea>';
    const clone = document.getElementById('clone') as HTMLTextAreaElement;
    const composer = document.getElementById('composer') as HTMLTextAreaElement;
    // jsdom has no layout; give only the real composer a box.
    const rect = { length: 1 } as unknown as DOMRectList;
    composer.getClientRects = () => rect;

    expect(getActiveAdapter('grok.com')!.insertPrompt('hello')).toBe(true);
    expect(composer.value).toBe('hello');
    expect(clone.value).toBe('');
  });

  it('writes into the grok tiptap editor, not the hidden textarea before it', () => {
    // Shape captured from the live page (2026-12).
    document.body.innerHTML =
      '<textarea id="hidden" aria-hidden="true"></textarea>' +
      '<div id="composer" class="tiptap ProseMirror" contenteditable="true" role="textbox"></div>';
    const adapter = getActiveAdapter('grok.com')!;
    expect(adapter.getInputBox()?.id).toBe('composer');
    expect(adapter.insertPrompt('hello')).toBe(true);
    expect(document.getElementById('composer')!.textContent).toBe('hello');
    expect((document.getElementById('hidden') as HTMLTextAreaElement).value).toBe('');
  });

  it('reports failure when the text does not stick, so the caller can copy instead', () => {
    document.body.innerHTML = '<textarea id="composer"></textarea>';
    const composer = document.getElementById('composer') as HTMLTextAreaElement;
    // A controlled input that rejects programmatic writes.
    Object.defineProperty(composer, 'value', { get: () => '', set: () => {} });
    expect(getActiveAdapter('grok.com')!.insertPrompt('hello')).toBe(false);
  });

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('returns false when no input box exists', () => {
    const adapter = getActiveAdapter('chatgpt.com')!;
    expect(adapter.insertPrompt('hello')).toBe(false);
  });

  it('inserts text into a contenteditable input and fires input event', () => {
    const el = document.createElement('div');
    el.setAttribute('contenteditable', 'true');
    el.id = 'prompt-textarea';
    document.body.append(el);
    let fired = false;
    el.addEventListener('input', () => { fired = true; });

    const adapter = getActiveAdapter('chatgpt.com')!;
    const ok = adapter.insertPrompt('hello world');

    expect(ok).toBe(true);
    expect(el.textContent).toContain('hello world');
    expect(fired).toBe(true);
  });

  it('replaces a textarea value and fires an input event', () => {
    const textarea = document.createElement('textarea');
    textarea.setAttribute('data-testid', 'prompt-textarea');
    textarea.value = 'existing draft text';
    document.body.append(textarea);
    let fired = false;
    textarea.addEventListener('input', () => { fired = true; });

    const adapter = getActiveAdapter('chatgpt.com')!;
    const ok = adapter.insertPrompt('hello world');

    expect(ok).toBe(true);
    expect(textarea.value).toBe('hello world');
    expect(fired).toBe(true);
  });

  it('replaces existing contenteditable content on claude.ai rather than concatenating', () => {
    const el = document.createElement('div');
    el.setAttribute('contenteditable', 'true');
    el.textContent = 'previously typed draft';
    document.body.append(el);

    const adapter = getActiveAdapter('claude.ai')!;
    const ok = adapter.insertPrompt('hello world');

    expect(ok).toBe(true);
    expect(el.textContent).toBe('hello world');
  });
});

describe('isWithinChat', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('matches nodes inside a claude assistant message', () => {
    document.body.innerHTML = '<div class="font-claude-message"><p id="a">hi</p></div>';
    const adapter = getActiveAdapter('claude.ai')!;
    expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
  });

  it('matches nodes inside a claude code web transcript row', () => {
    document.body.innerHTML =
      '<div data-testid="transcript-row" data-perf-row="assistant"><p id="a">hi</p></div>';
    const adapter = getActiveAdapter('claude.ai')!;
    expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
  });

  it('matches nodes inside a claude code web message entry', () => {
    document.body.innerHTML =
      '<div data-epitaxy-entry="msg_011" role="article"><pre id="a">code</pre></div>';
    const adapter = getActiveAdapter('claude.ai')!;
    expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
  });

  it('rejects the claude code web composer even though it sits beside the transcript', () => {
    document.body.innerHTML =
      '<div data-testid="epitaxy-virtual-transcript">' +
      '<div data-testid="transcript-row"><p>hi</p></div>' +
      '</div>' +
      '<div contenteditable="true" id="composer">draft</div>';
    const adapter = getActiveAdapter('claude.ai')!;
    expect(adapter.isWithinChat(document.getElementById('composer')!.firstChild)).toBe(false);
  });

  it('matches nodes inside a chatgpt message turn', () => {
    document.body.innerHTML = '<div data-message-author-role="assistant"><p id="a">hi</p></div>';
    const adapter = getActiveAdapter('chatgpt.com')!;
    expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
  });

  it('rejects nodes in the input box or page chrome', () => {
    document.body.innerHTML = '<textarea id="input"></textarea><nav id="side">x</nav>';
    expect(getActiveAdapter('claude.ai')!.isWithinChat(document.getElementById('input'))).toBe(false);
    expect(getActiveAdapter('chatgpt.com')!.isWithinChat(document.getElementById('side'))).toBe(false);
  });

  it('matches gemini text inside the chat history even when the message tags change', () => {
    document.body.innerHTML =
      '<div id="chat-history"><div class="conversation-container">' +
      '<renamed-response><p id="a">hi</p></renamed-response></div></div>' +
      '<input-container><div contenteditable="true" id="composer">draft</div></input-container>';
    const adapter = getActiveAdapter('gemini.google.com')!;
    expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
    expect(adapter.isWithinChat(document.getElementById('composer')!.firstChild)).toBe(false);
  });

  it('matches the signed-in gemini ui, which has only atomic classes and <article> turns', () => {
    // Shape captured from the live signed-in page (2026-12), classes trimmed.
    document.body.innerHTML =
      '<div class="base-ui-disable-scrollbar x9f619"><div class="x9f619">' +
      '<article class="x9f619 xeuugli"><div class="x9f619"><div id="690291b351637eca" class="x9f619">' +
      '<div class="x9f619"><section class="x9f619"><div class="x9f619"><div class="x9f619">' +
      '<p class="x9f619"><span id="a" class="x1ghz6dp">answer</span></p>' +
      '</div></div></section></div></div></div></article></div></div>' +
      '<div class="x9f619"><div contenteditable="true" id="composer">draft</div></div>';
    const adapter = getActiveAdapter('gemini.google.com')!;
    expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
    expect(adapter.isWithinChat(document.getElementById('composer')!.firstChild)).toBe(false);
  });

  it('rejects the gemini side nav even though <main> wraps it', () => {
    document.body.innerHTML =
      '<main><bard-sidenav><span id="nav">recent chat</span></bard-sidenav>' +
      '<div id="chat-history"><p>hi</p></div></main>';
    const adapter = getActiveAdapter('gemini.google.com')!;
    expect(adapter.isWithinChat(document.getElementById('nav')!.firstChild)).toBe(false);
  });

  it.each(['chatgpt.com', 'www.kimi.com', 'chat.deepseek.com', 'grok.com'])(
    'falls back to <main> on %s but never the composer or nav',
    (host) => {
      document.body.innerHTML =
        '<nav><a id="nav">old chat</a></nav>' +
        '<main><article><div class="renamed"><p id="a">hi</p></div></article>' +
        '<form><div contenteditable="true" id="composer">draft</div></form>' +
        '<button id="btn">copy</button></main>';
      const adapter = getActiveAdapter(host)!;
      expect(adapter.isWithinChat(document.getElementById('a')!.firstChild)).toBe(true);
      expect(adapter.isWithinChat(document.getElementById('composer')!.firstChild)).toBe(false);
      expect(adapter.isWithinChat(document.getElementById('nav')!.firstChild)).toBe(false);
      expect(adapter.isWithinChat(document.getElementById('btn')!.firstChild)).toBe(false);
    },
  );

  it('rejects a null node', () => {
    expect(getActiveAdapter('claude.ai')!.isWithinChat(null)).toBe(false);
  });
});

describe('getActiveAdapter host matching', () => {
  it('rejects a spoofed host that merely ends with claude.ai', () => {
    expect(getActiveAdapter('evilclaude.ai')).toBeNull();
  });

  it('rejects a spoofed host that merely ends with chatgpt.com', () => {
    expect(getActiveAdapter('evilchatgpt.com')).toBeNull();
  });

  it('rejects a spoofed host that merely ends with kimi.com', () => {
    expect(getActiveAdapter('evilkimi.com')).toBeNull();
    expect(getActiveAdapter('evilkimi.ai')).toBeNull();
  });

  it('does not match other google.com subdomains', () => {
    expect(getActiveAdapter('mail.google.com')).toBeNull();
    expect(getActiveAdapter('evilgemini.google.com')).toBeNull();
  });

  it('rejects a spoofed host that merely ends with deepseek.com', () => {
    expect(getActiveAdapter('evildeepseek.com')).toBeNull();
  });

  it('rejects a spoofed host that merely ends with grok.com', () => {
    expect(getActiveAdapter('evilgrok.com')).toBeNull();
  });

  it('accepts legitimate subdomains', () => {
    expect(getActiveAdapter('chat.claude.ai')?.id).toBe('claude');
  });
});
