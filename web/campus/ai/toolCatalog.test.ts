import { afterEach, describe, expect, test, vi } from 'vitest';
import { Completion, completionRequest } from '../../../server/contract/assistant.mjs';
import { readToolPreferences, discoverRuntime, invokeBrowserTool, browserToolCatalog, browserToolId, needsToolConfirmation, reachOf, toolCatalog, toolHistory } from './toolCatalog';

const outline = { name: 'icourse.outline', title: '查看 MOOC 课程目录', description: 'Read the open course outline.',
    annotations: { readOnlyHint: true, destructiveHint: false }, inputSchema: { type: 'object', properties: {}, additionalProperties: false } };
const situation = { week: null, class: null, campus: '仙林', memory: null };

describe('one available catalog for the picker and the model', () => {
    test('lists lent tools with their effect and requires an explicit opt-in before offering one', () => {
        const browser = browserToolCatalog([outline, { ...outline, name: 'mooc.submit', annotations: { destructiveHint: true, readOnlyHint: true } }, outline,
            { ...outline, name: 'draft.save', title: '保存草稿', annotations: { readOnlyHint: false } }, { ...outline, name: 'no-annotations', annotations: undefined }]);
        expect(browser.map(tool => [tool.capability, tool.readOnly])).toEqual([['icourse.outline', true], ['mooc.submit', false], ['draft.save', false]]);
        expect(browser[2]?.label).toBe('保存草稿');
        const disabledCampus = ['search'];
        expect(toolCatalog(situation, { disabledCampus, localRuntime: false }, browser).map(tool => tool.definition.function.name)).not.toContain(browserToolId(outline.name));
        const catalog = toolCatalog(situation, { disabledCampus, localRuntime: true }, browser.slice(0, 1));
        const name = browserToolId(outline.name);
        const request = completionRequest('deepseek', [], situation, 0, false, { tools: catalog.map(tool => tool.definition), preferred: [name] });
        expect(request.tools?.map(tool => tool.function.name)).not.toContain('search');
        expect(request.tools?.map(tool => tool.function.name)).not.toContain('remember');
        expect(request.tools?.at(-1)?.function.name).toBe(name);
        expect(request.messages[0]?.content).toContain(`点名了这些工具：${name}`);
        expect(browserToolId('icourse.outline')).not.toBe(browserToolId('icourse_doutline'));
    });

    test('accepts structured calls only for names declared to the model for this round', () => {
        const name = browserToolId(outline.name);
        const line = 'data: ' + JSON.stringify({ choices: [{ finish_reason: 'tool_calls', delta: { tool_calls: [
            { id: '1', index: 0, function: { name, arguments: '{}' } },
        ] } }] });
        const allowed = new Completion([name]);
        const denied = new Completion(['search']);
        allowed.take(line); denied.take(line);
        expect(allowed.result().message?.tool_calls?.[0]?.function.name).toBe(name);
        expect(denied.result().error).toBeDefined();
    });

    test('admits the same tools while varying confirmation based on their actual effects', () => {
        const write = { ...outline, name: 'filesystem_write_text', annotations: { readOnlyHint: false } };
        const items = toolCatalog({ ...situation, memory: '' }, { disabledCampus: [], localRuntime: true }, browserToolCatalog([outline, write]));
        const item = (name: string) => items.find(tool => tool.definition.function.name === name)!;
        expect(needsToolConfirmation('review', item('search'))).toBe(false);
        expect(needsToolConfirmation('review', item(browserToolId(outline.name)))).toBe(true);
        expect(needsToolConfirmation('read', item(browserToolId(outline.name)))).toBe(false);
        expect(needsToolConfirmation('read', item('remember'))).toBe(true);
        expect(needsToolConfirmation('approved', item('remember'))).toBe(false);
        expect(needsToolConfirmation('read', item('propose_task'))).toBe(false);
        expect(needsToolConfirmation('read', item(browserToolId(write.name)))).toBe(true);
        expect(needsToolConfirmation('approved', item(browserToolId(write.name)))).toBe(false);
    });

    test('keeps paired campus calls while omitting raw browser results from the free transport', () => {
        const lookup = { id: 'keep', type: 'function' as const, function: { name: 'search', arguments: '{}' } };
        const external = { ...lookup, id: 'drop', function: { ...lookup.function, name: browserToolId(outline.name) } };
        expect(toolHistory([
            { role: 'user', content: '课表资料' }, { role: 'assistant', content: null, tool_calls: [lookup, external] },
            { role: 'tool', content: '可展示', tool_call_id: 'keep' }, { role: 'tool', content: '课程目录', tool_call_id: 'drop' },
        ], new Set(), true)).toEqual([
            { role: 'user', content: '课表资料' }, { role: 'assistant', content: null, tool_calls: [lookup] },
            { role: 'tool', content: '可展示', tool_call_id: 'keep' },
        ]);
    });

    afterEach(() => vi.unstubAllGlobals());

    test('requires a deliberate opt-in even when old settings had the previous default', async () => {
        for (const entry of [null, '{}', '{', '{"runtime":true}', '{"localRuntime":1}', '{"localRuntime":false}']) {
            vi.stubGlobal('localStorage', { getItem: () => entry });
            expect(readToolPreferences().localRuntime).toBe(false);
            const signal = new AbortController().signal;
            expect(await discoverRuntime(signal)).toEqual({ state: 'disabled', granted: [] });
            await expect(invokeBrowserTool(browserToolCatalog([outline])[0]!, {}, signal)).rejects.toThrow('停用');
        }
        vi.stubGlobal('localStorage', { getItem: () => '{"localRuntime":true}' });
        expect(readToolPreferences().localRuntime).toBe(true);
    });

    test('reports only the actual workflow grants and clears the last snapshot on disable', () => {
        const browser = browserToolCatalog([outline]);
        const prompt = (state: 'ready' | 'offline' | 'unauthorized', granted = browser, localRuntime = true) => {
            const reach = reachOf({ state, granted }, { disabledCampus: [], localRuntime }, true, []);
            return completionRequest('deepseek', [], situation, 0, false, { reach }).messages[0]?.content;
        };
        expect(prompt('ready')).toContain('lrmcp）已连接');
        expect(prompt('ready')).toContain('查看 MOOC 课程目录');
        expect(prompt('ready', [])).toContain('没有授权');
        expect(prompt('offline')).toContain('没有连上');
        expect(prompt('unauthorized')).toContain('为本站授权');
        expect(prompt('ready', browser, false)).toContain('未启用');
        expect(prompt('ready', browser, false)).not.toContain('查看 MOOC 课程目录');
    });
});
