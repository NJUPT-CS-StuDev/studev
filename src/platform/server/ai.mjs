import { Completion, completionRequest, situationError, tools, toolsFor, reachError } from '../../campus/world/assistant.mjs';
import { externalAlias, externalDescription, externalParameters, externalSchemaBudget, externalToolLimit } from '../../campus/world/external-tools.mjs';
import { fail, readJson, response } from './common.mjs';

/**
 * The models the free quota answers with, asked in this order: EdgeOne Makers' built-in model first, then NVIDIA's
 * hosted ones, which were the quickest that call the tools right when measured on StuDev's own questions. One that
 * refuses, fails or has not begun within a while is passed over for the next; an answer once begun stays with its model.
 */
export const POOL = [
  { url: 'https://ai-gateway.edgeone.link/v1/chat/completions', key: 'MAKERS_MODELS_KEY', model: '@makers/deepseek-v4.1-flash' },
  { url: 'https://integrate.api.nvidia.com/v1/chat/completions', key: 'NVIDIA_API_KEY', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  { url: 'https://integrate.api.nvidia.com/v1/chat/completions', key: 'NVIDIA_API_KEY', model: 'poolside/laguna-xs-2.1' },
];
/** How long a model may take to begin answering before the next is asked, and to finish once it has. */
const BEGIN = 15000, FINISH = 90000;
/** Free model requests per person per day, including requests that continue after tool results. */
export const DAILY = 30;
const names = new Set(tools.map(tool => tool.function.name));
const bounded = (value, max) => typeof value === 'string' && value.length <= max;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const interrupted = 'AI 回答中断了，请重试。';

function externalCatalog(input = []) {
  const invalid = () => fail(400, 'AI_TOOLS_INVALID', '外部工具定义无效。');
  if (!Array.isArray(input) || input.length > externalToolLimit) invalid();
  const externalNames = new Set();
  let bytes = 0;
  const definitions = input.map(tool => {
    const fn = tool?.function;
    if (tool?.type !== 'function' || !object(fn) || typeof fn.name !== 'string' || !externalAlias.test(fn.name) ||
        externalNames.has(fn.name) || (fn.description !== undefined && !bounded(fn.description, 600))) invalid();
    const schema = externalParameters(fn.parameters);
    if (!schema || (bytes += schema.bytes) > externalSchemaBudget) invalid();
    externalNames.add(fn.name);
    return { type: 'function', function: { name: fn.name, description: externalDescription(fn.description ?? ''), parameters: schema.parameters } };
  });
  return { definitions, externalNames };
}

export function aiMessages(input, externalNames = new Set()) {
  if (!Array.isArray(input) || !input.length || input.length > 32) fail(400, 'AI_MESSAGES_INVALID', '对话过长，请新建对话。');
  const pending = new Set();
  const messages = input.map(item => {
    if (!item || !['user', 'assistant', 'tool'].includes(item.role) || !(bounded(item.content, 40000) || item.role === 'assistant' && item.content === null)) fail(400, 'AI_MESSAGES_INVALID', '对话格式无效。');
    if (item.role === 'tool') {
      if (!pending.delete(item.tool_call_id)) fail(400, 'AI_MESSAGES_INVALID', '工具结果与调用不匹配。');
      return { role: 'tool', content: item.content, tool_call_id: item.tool_call_id };
    }
    if (pending.size) fail(400, 'AI_MESSAGES_INVALID', '缺少工具结果。');
    const message = { role: item.role, content: item.content };
    if (item.role === 'assistant' && item.tool_calls !== undefined) {
      if (!Array.isArray(item.tool_calls) || !item.tool_calls.length || item.tool_calls.length > 8) fail(400, 'AI_MESSAGES_INVALID', '工具调用无效。');
      message.tool_calls = item.tool_calls.map(call => {
        if (!call || typeof call.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(call.id) || pending.has(call.id) || call.type !== 'function' ||
            !(names.has(call.function?.name) || externalNames.has(call.function?.name)) || !bounded(call.function?.arguments, 4096)) fail(400, 'AI_MESSAGES_INVALID', '工具调用无效。');
        pending.add(call.id);
        return { id: call.id, type: 'function', function: { name: call.function.name, arguments: call.function.arguments } };
      });
    }
    return message;
  });
  if (pending.size || messages[0].role !== 'user' || !['user', 'tool'].includes(messages.at(-1).role)) fail(400, 'AI_MESSAGES_INVALID', '对话顺序无效。');
  return messages;
}

/** The platform only proxies inference. Tools and personal writes execute on the person's device. */
export function createAiService({ identity, repo, env, now = Date.now, fetcher = fetch, measure = (_name, run) => run() }) {
  return async function handle(context, path) {
    if (path !== '/api/platform/ai') return null;
    const session = await measure('auth', () => identity.authenticate(context.request, { required: true, csrf: context.request.method === 'POST' }));
    if (context.request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED', '不支持此请求方式。');
    const pool = POOL.filter(member => env[member.key]);
    if (!pool.length) fail(503, 'AI_NOT_CONFIGURED', 'AI 服务尚未配置。');
    const body = await readJson(context.request, 131072);
    const { definitions, externalNames } = externalCatalog(body.externalTools);
    const messages = aiMessages(body.messages, externalNames);
    const invalid = situationError(body.situation);
    if (invalid) fail(400, 'AI_SITUATION_INVALID', invalid);
    if (body.last !== undefined && typeof body.last !== 'boolean') fail(400, 'AI_MESSAGES_INVALID', '对话格式无效。');
    const { week, campus, memory, instructions } = body.situation;
    const situation = { week, class: body.situation.class, campus, memory, instructions };
    const known = name => names.has(name) || externalNames.has(name);
    if (body.toolNames !== undefined && (!Array.isArray(body.toolNames) || body.toolNames.length > names.size + externalNames.size || body.toolNames.some(name => !known(name)))) fail(400, 'AI_TOOLS_INVALID', '工具选择无效。');
    if (body.preferredTools !== undefined && (!Array.isArray(body.preferredTools) || body.preferredTools.length > 16 || body.preferredTools.some(name => !known(name)))) fail(400, 'AI_TOOLS_INVALID', '工具选择无效。');
    if (body.reach !== undefined && reachError(body.reach)) fail(400, 'AI_TOOLS_INVALID', '连接状态无效。');
    const available = [...toolsFor(situation), ...definitions].filter(tool => body.toolNames === undefined || body.toolNames.includes(tool.function.name));
    await measure('quota', async () => {
      await repo.throttle('ai-minute', session.user.id, 12);
      // The free quota is shared by everyone; each person has a fair part of it a day.
      try { await repo.throttle('ai-day', session.user.id, DAILY, 86400); }
      catch (error) { if (error?.status === 429) fail(429, 'AI_DAILY', '今天的免费额度用完了，明天再来；也可以在模型里填自己的 API 继续用。'); throw error; }
    });
    const caller = context.request.signal;
    const allowed = body.last ? [] : available.map(tool => tool.function.name);
    let limited = 0;
    for (const member of pool) {
      if (caller?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      caller?.addEventListener('abort', cancel, { once: true });
      const beginning = setTimeout(cancel, BEGIN);
      const finish = setTimeout(cancel, FINISH);
      const cleanup = () => {
        clearTimeout(beginning);
        clearTimeout(finish);
        caller?.removeEventListener('abort', cancel);
      };
      let stage = 'request';
      let events;
      let selected = false;
      try {
        const first = await measure('inference', async () => {
          const upstream = await untilAbort(attempt.signal, () => fetcher(member.url, { method: 'POST',
            headers: { Authorization: `Bearer ${env[member.key]}`, 'Content-Type': 'application/json' },
            signal: attempt.signal,
            body: JSON.stringify(completionRequest(member.model, messages, situation, now(), body.last === true, { tools: available, preferred: body.preferredTools, reach: body.reach })) }));
          if (upstream.status === 429) limited++;
          if (!upstream.ok || !upstream.body) {
            logModelFailure(member.model, upstream.ok ? 'missing-body' : 'http', upstream.status);
            void upstream.body?.cancel().catch(() => {});
            return null;
          }
          stage = 'before-output';
          events = answerEvents(upstream.body, allowed, attempt.signal);
          return (await events.next()).value;
        });
        if (!first) continue;
        if (first.event === 'error') {
          logModelFailure(member.model, 'no-answer');
          continue;
        }
        clearTimeout(beginning);
        const { readable, writable } = new TransformStream();
        const result = response.stream(readable);
        selected = true;
        void writeAnswer(writable, first, events, member.model, caller, attempt.signal, cleanup);
        return result;
      } catch (error) {
        if (caller?.aborted) throw error;
        logModelFailure(member.model, failureStage(stage, attempt.signal, error));
      } finally {
        if (!selected) {
          cleanup();
          cancel();
          await events?.return();
        }
      }
    }
    if (limited === pool.length) fail(429, 'AI_QUOTA', '免费额度这会儿用的人太多了，稍后再试；也可以在模型里填自己的 API 继续用。');
    fail(502, 'AI_UPSTREAM_FAILED', 'AI 暂时无法响应，请稍后重试。');
  };
}

/**
 * The model's answer as it comes, in the platform's own few events, the same for every client: `delta` with the next
 * piece of what it says, then `message` with the whole turn, its tool calls put together, or `error`. What the model
 * thinks before answering is not passed on.
 */
async function* answerEvents(body, allowed, signal) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const reader = body.getReader();
  const completion = new Completion(allowed);
  let pending = '', leading = '', visible = false, done = false;
  try {
    readBody: while (!done) {
      const read = await untilAbort(signal, () => reader.read());
      done = read.done;
      const lines = (pending + (done ? decoder.decode() + '\n' : decoder.decode(read.value, { stream: true }))).split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        if (line.startsWith('data:') && line.slice(5).trim() === '[DONE]') break readBody;
        let content = completion.take(line);
        if (!content) continue;
        if (!visible) {
          leading += content;
          if (!leading.trim()) continue;
          content = leading;
          visible = true;
        }
        yield { event: 'delta', data: { content } };
      }
    }
    const { message, error } = completion.result();
    if (message?.content?.trim() || message?.tool_calls?.length) yield { event: 'message', data: { message } };
    else yield { event: 'error', data: { message: error ?? 'AI 未返回有效回答，请重试。' } };
  } finally {
    if (!done) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function untilAbort(signal, run) {
  if (!signal) return run();
  const error = () => new DOMException('The request was cancelled.', 'AbortError');
  if (signal.aborted) throw error();
  let abort;
  const cancelled = new Promise((_, reject) => { abort = () => reject(error()); });
  signal.addEventListener('abort', abort, { once: true });
  try { return await Promise.race([cancelled, Promise.resolve().then(run)]); }
  finally { signal.removeEventListener('abort', abort); }
}

function failureStage(stage, signal, error) {
  return signal.aborted ? stage + '-timeout' : error instanceof SyntaxError ? stage + '-invalid-event' : stage + '-error';
}

function logModelFailure(model, stage, status) {
  console.warn('platform-ai-provider', { model, stage, ...(status === undefined ? {} : { status }) });
}

async function writeAnswer(writable, first, events, model, caller, signal, cleanup) {
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = ({ event, data }) => untilAbort(caller, () => writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)));
  try {
    await send(first);
    for await (const frame of events) {
      if (frame.event === 'error') logModelFailure(model, 'incomplete-answer');
      await send(frame);
    }
  } catch (error) {
    if (!caller?.aborted) {
      logModelFailure(model, failureStage('during-output', signal, error));
      await send({ event: 'error', data: { message: interrupted } }).catch(() => {});
    }
  } finally {
    cleanup();
    await events.return();
    if (caller?.aborted) await writer.abort().catch(() => {});
    else await writer.close().catch(() => {});
    writer.releaseLock();
  }
}
