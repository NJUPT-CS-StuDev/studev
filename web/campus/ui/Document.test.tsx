import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { diagram, initialize, read, Stream } from 'docstream';
import { DIAGRAMS } from '../../../server/contract/assistant.mjs';
import { Doc, DocText } from './Document';
import { materialParts } from '../world/knowledge';

const fixture = [
    "# 渲染样例",
    "",
    "**加粗**、==重点==、H~2~O、x^2^，行内公式 $x^2$。",
    "",
    "$$",
    "x^2 + y^2 = z^2",
    "$$",
    "",
    "```mermaid",
    "flowchart LR",
    "  A[开始] --> B[进入课表]",
    "```",
    "",
    "```mermaid",
    "sequenceDiagram",
    "  学生->>助手: 提问",
    "  助手-->>学生: 流式回答",
    "```",
    "",
    "| 项目 | 数值 |",
    "| --- | --- |",
    "| A | 2 |",
    "",
].join('\n');
beforeAll(async () => {
    await initialize(new Uint8Array(await readFile(new URL('../../../node_modules/docstream/wasm/docstream_wasm_bg.wasm', import.meta.url))));
});

/** One of each kind the AI is told it may draw. */
const KIND_SAMPLES: Record<string, string> = {
    flowchart: 'flowchart LR\nA[问] --> B[答]', sequenceDiagram: 'sequenceDiagram\n我->>AI: 问\nAI-->>我: 答', stateDiagram: 'stateDiagram-v2\n[*] --> 待办\n待办 --> 完成',
    mindmap: 'mindmap\n  复习\n    高数\n    计组', gantt: 'gantt\ndateFormat HH:mm\n上课 :08:00, 95m\n自习 :10:00, 60m', timeline: 'timeline\n大一 : 入学\n大二 : 实习', pie: 'pie\n"上课" : 22\n"自习" : 15',
};

describe('documents drawn from the released kernel', () => {
    it('opens repeated and formatted material headings by the addresses assigned by the shared reader', () => {
        const source = '# 原文\n\n## 第一组\n\n### A **B** $x_1$\n\n问题一\n\n### A B $x_1$\n\n问题二\n\n## 第一组\n\n### A B $x_1$\n\n问题三';
        const headings = read(source).filter(block => block.type === 'heading');
        expect(new Set(headings.map(block => block.anchor)).size).toBe(headings.length);
        const html = renderToStaticMarkup(<DocText text={source} />);
        for (const heading of headings) expect(html).toContain(`id="${heading.anchor}"`);
        const stream = new Stream();
        try {
            stream.push(source);
            const parts = materialParts(stream.finish().blocks);
            expect(parts.flatMap(part => part.kind === 'section' ? [part.anchor] : [])).toEqual(headings.filter(block => block.level === 3).map(block => block.anchor));
            expect(parts.flatMap(part => part.kind === 'group' ? [part.anchor] : [])).toEqual(headings.filter(block => block.level === 2).map(block => block.anchor));
        } finally { stream.free(); }
    });
    it('draws every kind of diagram the AI is told it may draw', () => {
        for (const kind of DIAGRAMS) expect(diagram(KIND_SAMPLES[kind]!), kind).toMatch(/^<svg/);
    });
    it('draws formulas and diagrams alongside formatted text', () => {
        const html = renderToStaticMarkup(<DocText text={fixture} />);
        expect(html).toContain('class="doc-tex"');
        expect(html).toContain('class="doc-math"');
        expect(html.match(/class="doc-diagram"/g)).toHaveLength(2);
        expect(html).toContain('<path');
        expect(html).toContain('viewBox=');
        expect(html).toContain('进入课表');
        expect(html).toContain('流式回答');
        expect(html).toContain('<strong>加粗</strong>');
        expect(html).toContain('<mark>重点</mark>');
        expect(html).toContain('<sub>2</sub>');
        expect(html).toContain('<sup>2</sup>');
        expect(html).toContain('<table>');
    });

    it('renders every streamed prefix and ends with the same document', () => {
        const stream = new Stream();
        try {
            for (const part of fixture) {
                const update = stream.push(part);
                expect(() => renderToStaticMarkup(<Doc blocks={update.blocks} live />)).not.toThrow();
            }
            expect(renderToStaticMarkup(<Doc blocks={stream.finish().blocks} />)).toBe(renderToStaticMarkup(<DocText text={fixture} />));
        } finally { stream.free(); }
    });

    it('keeps unsupported diagrams and raw HTML readable without executing them', () => {
        const html = renderToStaticMarkup(<DocText text={'```mermaid\ngitGraph\n  commit\n```\n\n<img src=x onerror="alert(1)">\n\n<script>alert(1)</script>'} />);
        expect(html).toContain('gitGraph');
        expect(html).not.toContain('<figure');
        expect(html).not.toContain('onerror');
        expect(html).not.toContain('<script');
        expect(html).toContain('&lt;script&gt;');
    });

    it('draws HTML tables with cells spanning rows and columns', () => {
        const html = renderToStaticMarkup(<DocText text={'<table><tr><th>项</th><th>值</th></tr><tr><td rowSpan="2">H<sub>2</sub>O</td><td>$x$</td></tr><tr><td>b</td></tr></table>'} />);
        expect(html).toContain('<thead><tr><th>项</th><th>值</th></tr></thead>');
        expect(html).toContain('<td rowSpan="2">H<sub>2</sub>O</td>');
    });
});
