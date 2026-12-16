import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import QuestionPage from './QuestionPage';
import type { InterviewContext, PageDef } from './engine';

/**
 * Test helpers: draw a page from its question list and compare it with the
 * hand-written page it replaced. Pages are compared as parsed HTML with
 * attributes and class names sorted and spaces collapsed, so only real
 * differences (wording, structure, values) fail.
 */

export function canon(html: string): string {
  const root = document.createElement('div');
  root.innerHTML = html;
  const out: string[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || '').replace(/\s+/g, ' ');
      if (t) out.push(t);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const attrs = Array.from(el.attributes)
      .map((a) => {
        let v = a.value;
        if (a.name === 'class') v = v.split(/\s+/).filter(Boolean).sort().join(' ');
        return `${a.name}="${v}"`;
      })
      .filter((a) => a !== 'class=""')
      .sort();
    out.push(`\n<${el.tagName.toLowerCase()}${attrs.length ? ' ' + attrs.join(' ') : ''}>`);
    el.childNodes.forEach(visit);
    out.push(`</${el.tagName.toLowerCase()}>`);
  };
  root.childNodes.forEach(visit);
  // join and collapse text split across adjacent nodes
  return out.join('').replace(/ +/g, ' ');
}

export function ctxFor(data: any, formType: string, extra: Partial<InterviewContext> = {}): InterviewContext {
  return {
    data,
    formType,
    step: 1,
    errors: {},
    ui: {},
    setUi: () => {},
    update: () => {},
    ...extra,
  };
}

export const drawList = (def: PageDef, ctx: InterviewContext) =>
  canon(renderToStaticMarkup(<QuestionPage def={def} ctx={ctx} />));

export const drawLegacy = (el: React.ReactElement) => canon(renderToStaticMarkup(el));

/** Every plan type, for running a page through each. */
export const FORM_TYPES = [
  'powerOfAttorneyForm',
  'powerOfAttorneyForm2Person',
  'trustBasedEstatePlanSolo',
  'trustBasedEstatePlan2Person',
  'willBasedEstatePlan',
  'willBasedEstatePlan2Person',
  'minorChildEstatePlan',
  'minorChildEstatePlan2Person',
];
