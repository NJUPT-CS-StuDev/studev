import { describe, expect, it } from 'vitest';
import linen from '@hicancan/linen-ui/tokens.json';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import tokens from '../../../design/tokens.json';
import { renderWebTokens } from './web-tokens.mjs';

describe('web design tokens', () => {
  const css = renderWebTokens(tokens);
  const shared = readFileSync(createRequire(import.meta.url).resolve('@hicancan/linen-ui/style.css'), 'utf8');
  it('emits every shared palette token for both themes', () => {
    for (const palette of Object.values(tokens.color)) {
      for (const [name, value] of Object.entries(palette)) {
        const variable = name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
        expect(css).toContain(`--${variable}: ${value};`);
      }
    }
    expect(css).toContain(":root[data-theme='dark']");
  });
  it('derives aliases and all course slots from the shared palette', () => {
    expect(css).toContain('--blue: var(--brand)');
    expect(css).toContain('--color-google-blue: var(--brand)');
    for (const palette of Object.values(tokens.course)) {
      Object.values(palette).forEach((tone, index) => {
        for (const [part, value] of Object.entries(tone)) expect(css).toContain(`--course-tone-${index}-${part}: ${value};`);
      });
    }
  });
  it('regenerates aliases when the shared palette changes', () => {
    const changed = structuredClone(tokens);
    changed.color.light.brand = '#123456';
    expect(renderWebTokens(changed)).toContain('--brand: #123456');
    expect(renderWebTokens(changed)).not.toContain(`--brand: ${tokens.color.light.brand}`);
    expect(css).toContain('--motion-camera: 900ms');
    expect(css).toContain('--size-account-name-min: 48px');
    expect(shared).toContain('--motion-standard: 280ms');
    expect(shared).toContain('--radius-sheet: 20px');
    expect(shared).toContain('--size-search: 36px');
    expect(shared).toContain('--size-control: 40px');
    expect(shared).toContain('--size-target: 44px');
    expect(css).toContain('--asset-paper: ' + linen.color.light.paper);
  });
  it('keeps the native palette without adding another set of course identities', () => {
    const slots = Object.keys(tokens.course.light).length;
    expect(css).not.toContain(`--course-tone-${slots}-bg`);
    for (const palette of Object.values(tokens.course)) expect(new Set(Object.values(palette).map(tone => tone.bg)).size).toBe(slots);
  });
});
