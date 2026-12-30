// The recorder's selector engine. It runs inside the recorded page (an init script), so it is
// plain JavaScript in a string, and defines globalThis.__runveySelectors(el): the ranked
// selectors for one element, best first, at most five. The recorder keeps the first as the
// action's selector and the next three as its fallbacks.
//
// The ranking (help: "How the recorder picks selectors"); every kind that applies is added:
//   1 [data-testid]            2 #id (stable, unique)        3 [formcontrolname] (unique)
//   4 [name] (unique)          5 [aria-label] (unique, else tag-qualified)
//   6 tag[title] (≤ 60, unique)                              7 a[href] (unique, else path only)
//   8 input[type][placeholder] 9 role=<role>[name="…"]       10 tag.class:has-text("…")
//   11 tag.class1.class2 (unique)                            12 a path of ancestors, last
// Repeated texts are scoped to their row (tr, li, dt, dd, role row/listitem/option/treeitem, or a
// class ending in -card, -row, -item, -tile, -entry, -cell or -chip), by the row's own text.

export const MAX_CANDIDATES = 5;

export const selectorEngineScript = (): string => String.raw`
(function () {
  if (globalThis.__runveySelectors) return;

  // Counters from UI libraries (mat-option-57, :mui-12-3), and ids no stable page would use.
  var GENERATED_ID = /^(mat-|mdc-|cdk-|p-|:mui-).*-\d+$/;
  // Classes made by frameworks and CSS-in-JS tools; they change between builds.
  var GENERATED_CLASS = /^(ng-|mat-|mdc-|cdk-|css-|sc-|emotion-|_ng|\d)/;
  var ROW_CLASS = /-(card|row|item|tile|entry|cell|chip)$/i;
  var ICONS = 'mat-icon, .material-icons, .material-icons-outlined, .material-icons-round, ' +
    '.material-icons-sharp, .material-icons-two-tone, svg, i.fa, i.fas, i.far, i.fal';
  var TEXT_TAGS = ['BUTTON', 'A', 'SUMMARY', 'OPTION'];
  var DISPLAY_ONLY = ['MAT-ICON', 'MAT-PROGRESS-BAR', 'MAT-PROGRESS-SPINNER'];
  // For counting same-role elements on the page; replay uses Playwright's full role engine.
  var ROLE_QUERY = {
    button: 'button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]',
    link: 'a[href], [role="link"]',
    checkbox: 'input[type="checkbox"], [role="checkbox"]',
    radio: 'input[type="radio"], [role="radio"]',
    textbox: 'input:not([type]), input[type="text"], input[type="email"], input[type="password"], ' +
      'input[type="search"], input[type="tel"], input[type="url"], textarea, [role="textbox"]',
    combobox: 'select, [role="combobox"]',
    option: 'option, [role="option"]',
    tab: '[role="tab"]',
    menuitem: '[role="menuitem"]'
  };

  function squash(text) { return (text || '').trim().replace(/\s+/g, ' '); }
  function quote(value) { return value.replace(/"/g, '\\"'); }
  function count(selector) {
    try { return document.querySelectorAll(selector).length; } catch (_) { return 0; }
  }
  function unique(selector) { return count(selector) === 1; }

  function generatedId(id) {
    return !id || /^\d/.test(id) || id.indexOf(' ') >= 0 || id.length >= 100 || GENERATED_ID.test(id);
  }
  function stableClasses(el, max) {
    var out = [];
    for (var i = 0; i < el.classList.length && out.length < max; i++) {
      var c = el.classList[i];
      if (c.length > 0 && c.length < 40 && !GENERATED_CLASS.test(c)) out.push(c);
    }
    return out;
  }
  function tagWithClass(el) {
    var cls = stableClasses(el, 1)[0];
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '');
  }

  // The text a person sees, without icon-font ligature names such as "keyboard_backspace".
  function visibleText(el) {
    try {
      var copy = el.cloneNode(true);
      var icons = copy.querySelectorAll(ICONS);
      for (var i = icons.length - 1; i >= 0; i--) icons[i].remove();
      return squash(copy.innerText || copy.textContent);
    } catch (_) {
      return squash(el.innerText || el.textContent || el.value);
    }
  }
  function innerTextOf(el) {
    return squash(el.innerText || el.textContent);
  }
  // The first non-empty line of what el shows: a card's heading rather than all of its text.
  function firstLine(el) {
    var lines = (el.innerText || el.textContent || '').split('\n');
    for (var i = 0; i < lines.length; i++) if (squash(lines[i])) return squash(lines[i]);
    return '';
  }

  function isRow(node) {
    if (!node || !node.tagName) return false;
    var tag = node.tagName.toUpperCase();
    if (tag === 'TR' || tag === 'LI' || tag === 'DT' || tag === 'DD') return true;
    var role = (node.getAttribute('role') || '').toLowerCase();
    if (role === 'row' || role === 'listitem' || role === 'option' || role === 'treeitem') return true;
    for (var i = 0; i < node.classList.length; i++) if (ROW_CLASS.test(node.classList[i])) return true;
    return false;
  }
  // The nearest row around el within maxDepth levels, or null: never an arbitrary ancestor,
  // whose text would be the whole page.
  function rowOf(el, maxDepth) {
    var node = el.parentElement;
    for (var depth = 0; node && node !== document.body && depth < maxDepth; depth++) {
      if (isRow(node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  function roleOf(el) {
    var explicit = el.getAttribute('role');
    if (explicit) return explicit.toLowerCase();
    var tag = el.tagName.toUpperCase();
    var type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'BUTTON') return 'button';
    if (tag === 'A' && el.getAttribute('href')) return 'link';
    if (tag === 'SELECT') return 'combobox';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'OPTION') return 'option';
    if (tag === 'INPUT') {
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (['', 'text', 'email', 'password', 'search', 'tel', 'url'].indexOf(type) >= 0) return 'textbox';
    }
    return null;
  }
  // aria-label, then (for fields) the label for it or the placeholder, else the element's text,
  // icon names included: that is the name Chromium gives it, which a quoted role= name must equal.
  function accessibleName(el, role) {
    var label = el.getAttribute('aria-label');
    if (label && label.trim()) return squash(label);
    if (role === 'textbox' || role === 'checkbox' || role === 'radio' || role === 'combobox') {
      if (el.id) {
        try {
          var forIt = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          var text = forIt ? squash(forIt.innerText || forIt.textContent) : '';
          if (text) return text;
        } catch (_) {}
      }
      return squash(el.getAttribute('placeholder'));
    }
    return innerTextOf(el);
  }
  function roleSelector(el) {
    var role = roleOf(el);
    if (!role || !ROLE_QUERY[role]) return null;
    var name = accessibleName(el, role);
    if (!name || name.length > 60 || name.indexOf('"') >= 0) return null;
    // An icon's glyph name is part of this name ("keyboard_backspace Back"): the text form is better.
    if (!el.getAttribute('aria-label') && name !== visibleText(el) && !el.matches('input, select, textarea')) {
      return null;
    }
    var same = 0;
    try {
      var all = document.querySelectorAll(ROLE_QUERY[role]);
      for (var i = 0; i < all.length && same < 2; i++) if (accessibleName(all[i], role) === name) same++;
    } catch (_) { return null; }
    return same === 1 ? 'role=' + role + '[name="' + name + '"]' : null;
  }

  function textSelector(el) {
    var tag = el.tagName.toUpperCase();
    var material = tag.indexOf('MAT-') === 0 && DISPLAY_ONLY.indexOf(tag) < 0;
    var submit = tag === 'INPUT' && (el.type === 'submit' || el.type === 'button' || el.type === 'reset');
    if (TEXT_TAGS.indexOf(tag) < 0 && !material && !submit) return null;
    var text = visibleText(el);
    if (!text || text.length > 60 || text.indexOf('"') >= 0) return null;
    var base = tagWithClass(el);
    var own = base + ':has-text("' + text + '")';
    var same = 0;
    try {
      var all = document.querySelectorAll(base);
      for (var i = 0; i < all.length; i++) if (visibleText(all[i]) === text) same++;
    } catch (_) {}
    if (same <= 1) return own;
    // The same text on many elements (a Delete in every row): scope it to the row's own text.
    var row = rowOf(el, 8);
    if (!row) return null;
    var label = innerTextOf(row).replace(text, '').trim().slice(0, 60).trim();
    if (label.length < 3 || label.indexOf('"') >= 0) return null;
    return tagWithClass(row) + ':has-text("' + label + '") ' + own;
  }

  function classSelector(el) {
    var classes = stableClasses(el, 2);
    if (!classes.length) return null;
    var sel = el.tagName.toLowerCase() + '.' + classes.join('.');
    return unique(sel) ? sel : null;
  }

  // Up to five ancestors, stopping at a stable unique id, with :nth-of-type where siblings share
  // a tag.
  function cssPath(el) {
    var parts = [];
    var node = el;
    for (var depth = 0; node && node.tagName && depth < 5; depth++) {
      var tag = node.tagName.toUpperCase();
      if (tag === 'BODY' || tag === 'HTML') break;
      if (node.id && !generatedId(node.id) && unique('#' + CSS.escape(node.id))) {
        parts.unshift('#' + CSS.escape(node.id));
        return parts.join(' > ');
      }
      var classes = stableClasses(node, 2);
      var part = node.tagName.toLowerCase() + (classes.length ? '.' + classes.join('.') : '');
      var parent = node.parentElement;
      if (parent) {
        var siblings = [];
        for (var i = 0; i < parent.children.length; i++) {
          if (parent.children[i].tagName === node.tagName) siblings.push(parent.children[i]);
        }
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ') || el.tagName.toLowerCase();
  }
  // A positional path breaks when rows are added; inside a row, use the row's text instead. A
  // table row is named by its first non-empty cell (of the first three).
  function rowPath(el) {
    var row = rowOf(el, 12);
    if (!row) return null;
    var label;
    if (row.tagName.toUpperCase() === 'TR') {
      var cells = row.querySelectorAll('td, th');
      label = '';
      for (var i = 0; i < cells.length && i < 3 && !label; i++) label = innerTextOf(cells[i]);
      label = label.slice(0, 40);
    } else {
      label = firstLine(row).slice(0, 60);
    }
    if (label.length < 3 || label.indexOf('"') >= 0) return null;
    return tagWithClass(row) + ':has-text("' + label + '") ' + tagWithClass(el);
  }

  globalThis.__runveySelectors = function (el) {
    if (!(el instanceof Element)) return [];
    var out = [];
    function add(sel) {
      if (sel && out.indexOf(sel) < 0 && out.length < ${MAX_CANDIDATES}) out.push(sel);
    }

    var testId = el.getAttribute('data-testid');
    if (testId) add('[data-testid="' + quote(testId) + '"]');

    if (el.id && !generatedId(el.id) && unique('#' + CSS.escape(el.id))) add('#' + CSS.escape(el.id));

    var control = el.getAttribute('formcontrolname');
    if (control && unique('[formcontrolname="' + quote(control) + '"]')) {
      add('[formcontrolname="' + quote(control) + '"]');
    }

    var name = el.getAttribute('name');
    if (name && unique('[name="' + quote(name) + '"]')) add('[name="' + quote(name) + '"]');

    var aria = el.getAttribute('aria-label');
    if (aria) {
      var bare = '[aria-label="' + quote(aria) + '"]';
      if (unique(bare)) add(bare);
      else if (unique(el.tagName.toLowerCase() + bare)) add(el.tagName.toLowerCase() + bare);
    }

    var title = el.getAttribute('title');
    if (title && title.length <= 60) {
      var titled = el.tagName.toLowerCase() + '[title="' + quote(title) + '"]';
      if (unique(titled)) add(titled);
    }

    if (el.tagName === 'A') {
      var href = el.getAttribute('href');
      if (href && href !== '#' && href.indexOf('javascript:') < 0 && href.length < 300) {
        var link = 'a[href="' + quote(href) + '"]';
        if (unique(link)) add(link);
        else {
          var path = href.split('?')[0].split('#')[0];
          if (path && path !== '/' && unique('a[href*="' + quote(path) + '"]')) {
            add('a[href*="' + quote(path) + '"]');
          }
        }
      }
    }

    if (el.tagName === 'INPUT' && el.placeholder) {
      var typed = 'input[type="' + (el.type || 'text') + '"][placeholder="' + quote(el.placeholder) + '"]';
      if (unique(typed)) add(typed);
    }

    add(roleSelector(el));
    add(textSelector(el));
    // After the role and text forms: a class pair can be unique on this page by coincidence.
    add(classSelector(el));

    var positional = cssPath(el);
    if (positional.indexOf(':nth-of-type') >= 0) add(rowPath(el));
    add(positional);
    return out;
  };
})();
`;
