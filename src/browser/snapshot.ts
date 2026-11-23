import { createHash } from 'node:crypto';
import type { Page } from 'playwright';

export type ConsoleLogLevel = 'log' | 'info' | 'debug' | 'warn' | 'error' | 'pageerror';

export type ConsoleLogEvent = {
  timestamp: number;
  level: ConsoleLogLevel;
  text: string;
  stack?: string;
};

export type NetworkErrorEvent = {
  timestamp: number;
  url: string;
  status: number;
  statusText: string;
  method: string;
};

export type InteractiveElement = {
  role: string;
  name: string;
  selectorHint: string;
  disabled?: boolean;
  checked?: boolean;
  inViewport?: boolean;
};

type PageBuffers = {
  consoleLogs: ConsoleLogEvent[];
  networkErrors: NetworkErrorEvent[];
};

const pageBuffers = new WeakMap<Page, PageBuffers>();

// A chatty page (logging every frame, polling a failing endpoint) used to grow
// these buffers without limit for the whole session. Keep the newest entries.
export const MAX_BUFFERED_EVENTS = 1000;
const MAX_TEXT_CHARS = 4000;
const MAX_STACK_CHARS = 8000;
const MAX_URL_CHARS = 2000;

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);

const pushCapped = <T>(list: T[], item: T): void => {
  list.push(item);
  if (list.length > MAX_BUFFERED_EVENTS) list.splice(0, list.length - MAX_BUFFERED_EVENTS);
};

const normalizeLevel = (raw: string): ConsoleLogLevel => {
  if (raw === 'warning' || raw === 'warn') return 'warn';
  if (raw === 'error' || raw === 'info' || raw === 'debug' || raw === 'log') return raw;
  return 'log';
};

// Idempotent: listeners are registered at most once per page.
export function attachListeners(page: Page): void {
  if (pageBuffers.has(page)) return;

  const buffers: PageBuffers = { consoleLogs: [], networkErrors: [] };
  pageBuffers.set(page, buffers);

  page.on('console', (msg) => {
    pushCapped(buffers.consoleLogs, {
      timestamp: Date.now(),
      level: normalizeLevel(msg.type()),
      text: cut(msg.text(), MAX_TEXT_CHARS),
    });
  });

  page.on('pageerror', (err) => {
    const evt: ConsoleLogEvent = {
      timestamp: Date.now(),
      level: 'pageerror',
      text: cut(err.message, MAX_TEXT_CHARS),
    };
    if (err.stack) evt.stack = cut(err.stack, MAX_STACK_CHARS);
    pushCapped(buffers.consoleLogs, evt);
  });

  page.on('response', (resp) => {
    const status = resp.status();
    if (status >= 400) {
      pushCapped(buffers.networkErrors, {
        timestamp: Date.now(),
        url: cut(resp.url(), MAX_URL_CHARS),
        status,
        statusText: resp.statusText(),
        method: resp.request().method(),
      });
    }
  });

  page.on('requestfailed', (req) => {
    pushCapped(buffers.networkErrors, {
      timestamp: Date.now(),
      url: cut(req.url(), MAX_URL_CHARS),
      status: 0,
      statusText: req.failure()?.errorText ?? 'request failed',
      method: req.method(),
    });
  });
}

export function captureConsoleLogs(page: Page, sinceTimestamp: number): ConsoleLogEvent[] {
  const buffers = pageBuffers.get(page);
  if (!buffers) return [];
  return buffers.consoleLogs.filter((e) => e.timestamp >= sinceTimestamp);
}

export function captureNetworkErrors(page: Page, sinceTimestamp: number): NetworkErrorEvent[] {
  const buffers = pageBuffers.get(page);
  if (!buffers) return [];
  return buffers.networkErrors.filter((e) => e.timestamp >= sinceTimestamp);
}

type RawElement = {
  role: string;
  name: string;
  disabled: boolean;
  checked?: boolean;
  inViewport: boolean;
};

// Enumerate interactive elements from inside the browser. We compute role and
// accessible name ourselves (ARIA tag/input-type mapping + aria-label/
// labelledby/labels/placeholder/text fallbacks) because Playwright 1.48 no
// longer exposes `page.accessibility.snapshot()` as a public API.
export async function captureAccessibilitySnapshot(page: Page): Promise<InteractiveElement[]> {
  const raw = await page.evaluate<RawElement[]>(() => {
    const TAG_ROLE: Record<string, string> = {
      a: 'link',
      button: 'button',
      select: 'combobox',
      textarea: 'textbox',
    };
    const INPUT_TYPE_ROLE: Record<string, string> = {
      checkbox: 'checkbox',
      radio: 'radio',
      range: 'slider',
      number: 'spinbutton',
      search: 'searchbox',
      submit: 'button',
      button: 'button',
      reset: 'button',
      image: 'button',
      text: 'textbox',
      email: 'textbox',
      password: 'textbox',
      tel: 'textbox',
      url: 'textbox',
      date: 'textbox',
      'datetime-local': 'textbox',
      time: 'textbox',
    };
    const INTERACTIVE = new Set([
      'button',
      'link',
      'textbox',
      'combobox',
      'checkbox',
      'radio',
      'switch',
      'menuitem',
      'menuitemcheckbox',
      'menuitemradio',
      'tab',
      'slider',
      'spinbutton',
      'searchbox',
      'option',
    ]);

    const computeRole = (el: Element): string | null => {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input') {
        const type = ((el as HTMLInputElement).type ?? 'text').toLowerCase();
        return INPUT_TYPE_ROLE[type] ?? 'textbox';
      }
      return TAG_ROLE[tag] ?? null;
    };

    const computeName = (el: Element): string => {
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return ariaLabel.trim();

      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const parts: string[] = [];
        for (const id of labelledBy.split(/\s+/)) {
          const ref = document.getElementById(id);
          if (ref) parts.push((ref.textContent ?? '').trim());
        }
        const joined = parts.join(' ').trim();
        if (joined) return joined;
      }

      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
        const formEl = el as HTMLInputElement;
        const first = formEl.labels?.[0];
        if (first) return (first.textContent ?? '').trim();
        if (formEl.placeholder) return formEl.placeholder.trim();
        const title = el.getAttribute('title');
        if (title) return title.trim();
      }

      const text = (el as HTMLElement).innerText ?? el.textContent ?? '';
      return text.replace(/\s+/g, ' ').trim();
    };

    const nodes = document.querySelectorAll(
      'a, button, input, select, textarea, [role], [tabindex]',
    );
    const out: RawElement[] = [];

    const vpW = window.innerWidth;
    const vpH = window.innerHeight;
    for (const el of Array.from(nodes)) {
      const role = computeRole(el);
      if (!role || !INTERACTIVE.has(role)) continue;
      const name = computeName(el).slice(0, 200);
      const disabled = 'disabled' in el && (el as HTMLInputElement).disabled === true;
      const rect = el.getBoundingClientRect();
      const inViewport =
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top < vpH &&
        rect.bottom > 0 &&
        rect.left < vpW &&
        rect.right > 0;
      const item: RawElement = { role, name, disabled, inViewport };
      if (role === 'checkbox' || role === 'radio' || role === 'switch') {
        item.checked = (el as HTMLInputElement).checked === true;
      }
      out.push(item);
    }
    return out;
  });

  return raw.map((e) => {
    // Escape backslashes first, then quotes, so names like `C:\temp` or `say "hi"`
    // still produce a valid Playwright role selector.
    const escaped = e.name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const selectorHint = e.name ? `role=${e.role}[name="${escaped}"]` : `role=${e.role}`;
    const result: InteractiveElement = {
      role: e.role,
      name: e.name,
      selectorHint,
      inViewport: e.inViewport,
    };
    if (e.disabled) result.disabled = true;
    if (e.checked !== undefined) result.checked = e.checked;
    return result;
  });
}

export async function captureVisibleText(page: Page, maxChars = 2000): Promise<string> {
  try {
    const text = await page.evaluate(() => {
      const body = document.body;
      if (!body) return '';
      return (body.innerText ?? '').replace(/\s+/g, ' ').trim();
    });
    return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
  } catch {
    return '';
  }
}

// Normalize structure (strip scripts/styles + volatile attrs) before hashing
// so unrelated repaints don't produce false "domChanged" diffs.
export async function captureDOMHash(page: Page): Promise<string> {
  try {
    const normalized = await page.evaluate(() => {
      const clone = document.documentElement.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
      clone.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          if (/^(data-nonce|data-timestamp|data-reactid|data-uuid)$/i.test(attr.name)) {
            el.removeAttribute(attr.name);
          }
          if (attr.name === 'id' && /^(__|react-|mui-|aria-[0-9])/i.test(attr.value)) {
            el.removeAttribute(attr.name);
          }
        }
      });
      return clone.outerHTML.replace(/>\s+</g, '><').replace(/\s+/g, ' ');
    });
    return createHash('sha256').update(normalized).digest('hex');
  } catch {
    return 'error';
  }
}
