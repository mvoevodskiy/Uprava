import { describe, expect, it } from 'vitest';
import { annotateI18nDom, i18nAttr } from '../src/i18n';

/**
 * Minimal DOM stand-in: annotateI18nDom only needs instanceof Element, tagName, attributes,
 * child nodes (elements and text) and textContent, so the unit test runs without jsdom.
 */
class FakeNode {
  nodeType = 0;
  nodeValue: string | null = null;
  nextSibling: FakeNode | null = null;
  parent: FakeElement | null = null;
}
class FakeText extends FakeNode {
  constructor(text: string) { super(); this.nodeType = 3; this.nodeValue = text; }
}
class FakeElement extends FakeNode {
  tagName: string;
  attrs = new Map<string, string>();
  childNodes: FakeNode[] = [];
  constructor(tag: string, attrs: Record<string, string> = {}, children: Array<FakeElement | FakeText | string> = []) {
    super();
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    for (const c of children) this.append(typeof c === 'string' ? new FakeText(c) : c);
  }
  append(n: FakeNode) { n.parent = this; this.childNodes.push(n); this.relink(); }
  relink() { this.childNodes.forEach((n, i) => { n.nextSibling = this.childNodes[i + 1] ?? null; }); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get childrenEls() { return this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement); }
  get firstElementChild(): FakeElement | null { return this.childrenEls[0] ?? null; }
  get nextElementSibling(): FakeElement | null {
    if (!this.parent) return null;
    const sib = this.parent.childrenEls;
    return sib[sib.indexOf(this) + 1] ?? null;
  }
  get textContent(): string { return this.childNodes.map((n) => (n instanceof FakeElement ? n.textContent : n.nodeValue ?? '')).join(''); }
  getAttribute(k: string) { return this.attrs.has(k) ? this.attrs.get(k)! : null; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
}
(globalThis as Record<string, unknown>).Element = FakeElement;

const el = (tag: string, attrs?: Record<string, string>, children?: Array<FakeElement | FakeText | string>) => new FakeElement(tag, attrs, children);
const map = new Map<string, string>([
  ['Сохранить', 'ui.common.save'],
  ['Поиск', 'ui.common.search'],
  ['Настройки', 'ui.settings.title'],
  ['Закрыть', 'ui.common.close'],
]);
const run = (root: FakeElement | { firstElementChild: FakeElement | null }) => annotateI18nDom(root as unknown as ParentNode, map);

describe('annotateI18nDom', () => {
  it('marks elements whose text matches a dictionary entry', () => {
    const btn = el('button', {}, ['  Сохранить ']);
    const other = el('span', {}, ['Произвольный текст']);
    const root = el('div', {}, [btn, other]);
    expect(run(root)).toBe(1);
    expect(btn.getAttribute('data-i18n-key')).toBe('ui.common.save');
    expect(other.getAttribute('data-i18n-key')).toBeNull();
    // Idempotent: a second pass does not count already annotated elements.
    expect(run(root)).toBe(0);
  });

  it('annotates placeholder, title and aria-label attributes', () => {
    const input = el('input', { placeholder: 'Поиск', title: 'Настройки', 'aria-label': 'Закрыть' });
    const root = el('div', {}, [input]);
    expect(run(root)).toBe(3);
    expect(input.getAttribute('data-i18n-placeholder')).toBe('ui.common.search');
    expect(input.getAttribute('data-i18n-title')).toBe('ui.settings.title');
    expect(input.getAttribute('data-i18n-aria-label')).toBe('ui.common.close');
  });

  it('uses direct text of mixed elements and descends into nested children', () => {
    const deep = el('b', {}, ['Настройки']);
    const mixed = el('p', {}, ['Сохранить', el('i', {}, ['Поиск'])]);
    const root = el('section', {}, [el('div', {}, [deep, mixed])]);
    run(root);
    expect(deep.getAttribute('data-i18n-key')).toBe('ui.settings.title');
    expect(mixed.getAttribute('data-i18n-key')).toBe('ui.common.save');
    expect((mixed.childNodes[1] as FakeElement).getAttribute('data-i18n-key')).toBe('ui.common.search');
  });

  it('skips pre/script content and respects explicit annotations', () => {
    const pre = el('pre', {}, ['Сохранить']);
    const explicit = el('span', { 'data-i18n-explicit': '1', 'data-i18n-key': 'custom.key' }, ['Сохранить']);
    const insidePre = el('span', {}, ['Настройки']);
    pre.append(insidePre);
    run(el('div', {}, [pre, explicit]));
    expect(pre.getAttribute('data-i18n-key')).toBeNull();
    expect(insidePre.getAttribute('data-i18n-key')).toBeNull();
    expect(explicit.getAttribute('data-i18n-key')).toBe('custom.key');
  });

  it('walks document-like roots and does nothing with an empty dictionary', () => {
    const a = el('span', {}, ['Закрыть']);
    const docLike = { firstElementChild: a } as unknown as ParentNode;
    expect(annotateI18nDom(docLike, map)).toBe(1);
    expect(a.getAttribute('data-i18n-key')).toBe('ui.common.close');
    expect(annotateI18nDom(el('div', {}, [el('i', {}, ['Сохранить'])]) as unknown as ParentNode, new Map())).toBe(0);
  });

  it('i18nAttr returns the explicit attribute', () => {
    expect(i18nAttr('ui.common.save')).toEqual({ 'data-i18n-key': 'ui.common.save' });
  });
});
