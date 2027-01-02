import DOMPurify from 'dompurify';

// HTML for the Document Converter, made safe to preview and to print: DOMPurify's allow-list,
// plus nothing that reaches out. Only data: images, #fragments and link addresses survive.
const purify = DOMPurify(window);

const FORBID_TAGS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'meta',
  'link',
  'base',
  'noscript',
];
const URL_ATTRS = [
  'src',
  'href',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'background',
  'cite',
  'longdesc',
  'data',
];

// A link's address fetches nothing while the page renders, so <a> keeps web and email addresses;
// any other element's href (SVG <use>, <image>) would load it, so those keep only #fragments.
const LINK_ADDRESS = /^(https?:|mailto:)/i;

const keepUrl = (tag: string, attr: string, value: string) => {
  const v = value.trim();
  if (attr === 'href' || attr === 'xlink:href') {
    return v.startsWith('#') || (tag === 'a' && LINK_ADDRESS.test(v));
  }
  return /^data:image\//i.test(v);
};

const REMOTE_URL = /url\(\s*(['"]?)(?!\s*data:)[^)]*\)/gi;

// @import and url() that isn't data: go; everything else in the stylesheet stays.
const cleanStylesheet = (css: string) =>
  css.replace(/@import[^;]*;?/gi, '').replace(REMOTE_URL, 'none');

// A style attribute keeps only the declarations that don't fetch anything.
const cleanDeclarations = (css: string) =>
  css
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/url\(\s*(['"]?)(?!\s*data:)/i.test(d) && !/@import/i.test(d))
    .join(';');

purify.addHook('uponSanitizeElement', (node) => {
  if (node.nodeName === 'STYLE' && node.textContent)
    node.textContent = cleanStylesheet(node.textContent);
});
purify.addHook('afterSanitizeAttributes', (node) => {
  if (!(node instanceof Element)) return;
  for (const attr of URL_ATTRS) {
    const value = node.getAttribute(attr);
    if (value !== null && !keepUrl(node.localName, attr, value)) node.removeAttribute(attr);
  }
  node.removeAttribute('srcset');
  const style = node.getAttribute('style');
  if (style !== null) {
    const clean = cleanDeclarations(style);
    if (clean) node.setAttribute('style', clean);
    else node.removeAttribute('style');
  }
});

export function sanitiseHtml(html: string): string {
  return purify.sanitize(html, {
    FORBID_TAGS,
    ADD_TAGS: ['style'],
    FORCE_BODY: true,
  });
}
