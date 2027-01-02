import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SafeMarkdown } from './SafeMarkdown.tsx';

const renderMd = (text: string) => render(<SafeMarkdown text={text} />).container;

describe('SafeMarkdown', () => {
  it('a script tag renders as text', () => {
    const c = renderMd('Hello <script>alert(1)</script> there');
    expect(c.querySelector('script')).toBeNull();
    expect(c.textContent).toContain('<script>alert(1)</script>');
  });

  it('an image renders as its alt text, not an img', () => {
    const c = renderMd('See ![the login form](https://example.com/x.png) here');
    expect(c.querySelector('img')).toBeNull();
    expect(c.textContent).toContain('the login form');
    expect(c.textContent).not.toContain('x.png');
  });

  it('a javascript: link renders as plain text', () => {
    const c = renderMd('Click [here](javascript:alert(1)) now');
    expect(c.querySelector('a')).toBeNull();
    expect(c.textContent).toContain('here');
  });

  it('an https link shows its URL', () => {
    renderMd('Read [the status page](https://status.example.com/orders) first');
    const link = screen.getByRole('link', { name: /the status page/ });
    expect(link).toHaveAttribute('href', 'https://status.example.com/orders');
    expect(link).toHaveAttribute('rel', 'noreferrer noopener');
    expect(link.textContent).toContain('https://status.example.com/orders');
  });

  it('paragraphs, lists, emphasis and code', () => {
    const c = renderMd(
      'First **bold** and *soft* with `code`.\n\n- one\n- two\n\n1. a\n2. b\n\n```\nconst x = 1;\n```',
    );
    expect(c.querySelector('strong')?.textContent).toBe('bold');
    expect(c.querySelector('em')?.textContent).toBe('soft');
    expect(c.querySelector('p code')?.textContent).toBe('code');
    expect(c.querySelectorAll('ul li')).toHaveLength(2);
    expect(c.querySelectorAll('ol li')).toHaveLength(2);
    expect(c.querySelector('pre code')?.textContent).toBe('const x = 1;');
  });
});
