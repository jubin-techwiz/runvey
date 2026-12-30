import { z } from 'zod';
import { selectorEngineScript } from './selector-engine.ts';

// The script the recorder adds to every page it records. It watches what the person does and
// reports each action to the server through a binding (named per recording):
//   click     a click on anything but a text field, a select, a label, a checkbox or a radio;
//   fill      a text field whose value changed, when it loses focus (or the recording stops);
//   select    a <select> that changed;
//   check / uncheck   a checkbox or radio that changed.
// Navigations aren't reported from here: the server sees them from the browser itself. A password
// field's value is sent to the server with isPassword set; the server never passes it on.

// What the binding receives. The page could call the binding itself, so it's checked.
export const CapturedAction = z.object({
  type: z.enum(['click', 'fill', 'select', 'check', 'uncheck']),
  selector: z.string().max(2000),
  fallbackSelectors: z.array(z.string().min(1).max(2000)).max(3),
  value: z.string().max(100_000).optional(),
  isPassword: z.boolean().optional(),
  url: z.string().max(8192),
});
export type CapturedAction = z.infer<typeof CapturedAction>;

// Records a text field that still has focus, before the recording stops.
export const FLUSH_FUNCTION = '__runveyFlushCapture';

export const captureScript = (binding: string): string => `
${selectorEngineScript()}
(function () {
  if (globalThis.__runveyCaptureInstalled) return;
  globalThis.__runveyCaptureInstalled = true;

  var TEXT_TYPES = ['text', 'email', 'password', 'number', 'tel', 'search', 'url', 'date', 'time',
    'datetime-local', 'month', 'week', 'color'];
  var SVG_PARTS = ['SVG', 'PATH', 'G', 'CIRCLE', 'RECT', 'LINE', 'POLYLINE', 'POLYGON', 'ELLIPSE',
    'USE', 'DEFS', 'TITLE', 'TEXT', 'TSPAN'];
  // Angular Material controls that should be the click target, not the spans inside them.
  var MATERIAL = ['MAT-OPTION', 'MAT-SELECT', 'MAT-BUTTON', 'MAT-ICON-BUTTON', 'MAT-MENU-ITEM',
    'MAT-LIST-OPTION', 'MAT-CHIP', 'MAT-TAB', 'MAT-SLIDE-TOGGLE', 'MAT-CHECKBOX',
    'MAT-RADIO-BUTTON', 'MAT-BUTTON-TOGGLE'];
  var INLINE = ['SPAN', 'EM', 'STRONG', 'I', 'B', 'SMALL', 'ABBR', 'MAT-ICON'];

  var focused = null;
  var focusedSelectors = [];
  var dirty = false;

  function report(type, el, selectors, extra) {
    var action = {
      type: type,
      selector: selectors[0] || '',
      fallbackSelectors: selectors.slice(1, 4),
      url: location.href
    };
    if (extra) for (var k in extra) action[k] = extra[k];
    try { globalThis[${JSON.stringify(binding)}](action); } catch (_) {}
  }

  function isTextField(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toUpperCase();
    if (tag === 'TEXTAREA') return true;
    return tag === 'INPUT' && TEXT_TYPES.indexOf((el.type || 'text').toLowerCase()) >= 0;
  }
  function isToggle(el) {
    return el.tagName.toUpperCase() === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio');
  }

  // The element a click means: out of SVG internals, up to a Material control, and from an inline
  // label or icon up to its button or link.
  function clickTarget(start) {
    var el = start;
    while (el && el.tagName && SVG_PARTS.indexOf(el.tagName.toUpperCase()) >= 0) el = el.parentElement;
    if (!el || el === document.body || !el.tagName) return null;
    var up = el.parentElement;
    for (var depth = 0; up && up !== document.body && depth < 5; depth++) {
      if (MATERIAL.indexOf(up.tagName.toUpperCase()) >= 0) { el = up; break; }
      up = up.parentElement;
    }
    if (INLINE.indexOf(el.tagName.toUpperCase()) >= 0) {
      var anc = el.parentElement;
      for (var d = 0; anc && anc !== document.body && d < 5; d++) {
        var tag = anc.tagName.toUpperCase();
        if (tag === 'BUTTON' || tag === 'A') { el = anc; break; }
        if (tag !== 'SPAN' && tag !== 'DIV' && INLINE.indexOf(tag) < 0) break;
        anc = anc.parentElement;
      }
    }
    return el;
  }

  function flushFill() {
    if (focused && dirty) {
      report('fill', focused, focusedSelectors, {
        value: focused.value,
        isPassword: (focused.type || '').toLowerCase() === 'password'
      });
    }
    dirty = false;
    focused = null;
  }
  globalThis.${FLUSH_FUNCTION} = flushFill;

  document.addEventListener('click', function (e) {
    var el = clickTarget(e.target);
    if (!el || el === document.body) return;
    var tag = el.tagName.toUpperCase();
    // A combobox input opens a dropdown: that click matters on replay.
    var combobox = tag === 'INPUT' && el.getAttribute('role') === 'combobox';
    if ((isTextField(el) && !combobox) || tag === 'SELECT' || tag === 'LABEL' || isToggle(el)) return;
    if (tag === 'A') {
      // An in-page anchor only scrolls; hash routes (#/…) do navigate.
      var href = el.getAttribute('href') || '';
      if (href.charAt(0) === '#' && href.indexOf('#/') !== 0) return;
    }
    report('click', el, globalThis.__runveySelectors(el));
  }, true);

  document.addEventListener('focus', function (e) {
    var el = e.target;
    if (!(el instanceof Element) || !isTextField(el)) return;
    if (focused && focused !== el) flushFill();
    focused = el;
    focusedSelectors = globalThis.__runveySelectors(el);
    dirty = false;
  }, true);

  document.addEventListener('input', function (e) {
    if (e.target === focused) dirty = true;
  }, true);

  document.addEventListener('blur', function (e) {
    if (e.target === focused) flushFill();
  }, true);

  // Enter in a field sends its form without a blur: the field is reported first, so its fill
  // comes before the submit button's click (which the browser makes for an implicit submit).
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target === focused && focused.tagName.toUpperCase() !== 'TEXTAREA') {
      flushFill();
    }
  }, true);

  // A page that unloads with a field still focused keeps what was typed in it.
  window.addEventListener('pagehide', function () {
    if (focused) flushFill();
  }, true);

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!(el instanceof Element)) return;
    if (el.tagName.toUpperCase() === 'SELECT') {
      report('select', el, globalThis.__runveySelectors(el), { value: el.value });
    } else if (isToggle(el)) {
      report(el.checked ? 'check' : 'uncheck', el, globalThis.__runveySelectors(el));
    }
  }, true);
})();
`;
