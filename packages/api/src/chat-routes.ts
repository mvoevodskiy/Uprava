/**
 * Chats between people and company employees (agent employees, typically the director).
 *  GET  /api/v1/companies/:cid/chats                          list chat threads of the company
 *  GET  /api/v1/companies/:cid/agents/:aid/chat               thread + messages + agent info (creates the thread on first open)
 *  POST /api/v1/companies/:cid/agents/:aid/chat/messages      person message -> agent run with live company context
 *  POST /api/v1/companies/:cid/agents/:aid/chat/refresh       collect the reply of a chat run that was still running
 */
import type { Hono } from 'hono';
import * as D from '@uprava/db';
import { DomainError } from '@uprava/db';
import type { Deps, Env } from './context';
import { audit, body, str } from './routes';
import {
  type C, actorTaskKind, attributeRunCost, iso, loadCompany, loadCompanyAgent, num, readRunOutcome, requireManagerRole,
  runnerWorkspaceTree, startAgentRun, waitForRun, type RunOutcome,
} from './management-common';

export const CHAT_WAIT_MS = 25_000;
const MAX_MESSAGE_CHARS = 8_000;

function agentView(a: D.AgentRow) {
  return {
    id: a.id, displayName: a.display_name, roleKey: a.role_key, status: a.status, description: a.description ?? null,
    monthlyLimitMinor: a.monthly_limit_minor === null || a.monthly_limit_minor === undefined ? null : num(a.monthly_limit_minor),
  };
}

function messageView(m: D.ChatMessageRow) {
  return { id: m.id, senderKind: m.sender_kind, senderId: m.sender_id, body: m.body, runId: m.run_id, metadata: m.metadata ?? {}, createdAt: iso(m.created_at) };
}

/** Person messages whose run has no agent/system reply yet. */
async function pendingRuns(deps: Deps, chatId: string): Promise<Array<{ runId: string; messageId: string }>> {
  return deps.db.query<{ runId: string; messageId: string }>(
    `SELECT p.run_id AS "runId", p.id AS "messageId" FROM company_chat_messages p
      WHERE p.chat_id = $1 AND p.sender_kind = 'person' AND p.run_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM company_chat_messages r WHERE r.chat_id = p.chat_id AND r.run_id = p.run_id AND r.sender_kind IN ('agent','system'))
      ORDER BY p.created_at`, [chatId]);
}

async function buildCompanyContext(deps: Deps, company: D.CompanyRow, agent: D.AgentRow, chatId: string, personText: string): Promise<string> {
  const db = deps.db;
  const co = company as D.CompanyRow & { goal?: string | null; strategy?: string | null; product_url?: string | null; status?: string };
  const staff = await D.listAgents(db, company.id);
  const initiatives = await db.query<{ title: string; type: string; status: string }>(
    'SELECT title, type, status FROM initiatives WHERE company_id = $1 ORDER BY created_at DESC LIMIT 20', [company.id]);
  const tree = await runnerWorkspaceTree(deps, company.exec_company_id);
  const tasks = await D.listCompanyTasks(db, company.id, { openOnly: true });
  const history = await D.listChatMessages(db, chatId, 13);
  const skill = await D.getAgentActiveSkill(db, agent.id);
  const spendRows = await db.query<{ rub_minor: string; runs: string }>('SELECT coalesce(sum(rub_minor), 0)::text AS rub_minor, count(*)::text AS runs FROM cost_attributions WHERE company_id = $1', [company.id]).catch(() => []);
  const spend = spendRows[0] ?? null;
  const L: string[] = [];
  L.push(`Ты — ${agent.display_name} (роль: ${agent.role_key}), сотрудник компании «${company.name}» в системе «Управа».`);
  L.push('С тобой в чате общается человек из управляющей команды (владелец или директор холдинга). Отвечай по-русски, конкретно и честно, опираясь на факты ниже. Если данных нет — так и скажи, не выдумывай. Если договорённость требует работы, зафиксируй её внутренней задачей (create_internal_task) или передай коллеге (handoff_task).');
  L.push('', '## Компания');
  L.push(`Название: ${company.name}; статус: ${co.status ?? (company.archived_at ? 'archived' : 'active')}; месячный бюджет: ${(num(company.monthly_budget_minor) / 100).toFixed(2)} ₽`);
  if (spend) L.push(`Фактический расход на ИИ-модели (по данным казначейства): ${(num(spend.rub_minor) / 100).toFixed(2)} ₽ (учтено прогонов: ${num(spend.runs)})`);
  L.push(`Цель: ${co.goal?.trim() || 'не задана'}`);
  L.push(`Стратегия: ${co.strategy?.trim() || 'не задана'}`);
  L.push(`Адрес продукта: ${co.product_url?.trim() || 'не задан'}`);
  if (agent.description) L.push(`Твоё описание: ${agent.description}`);
  L.push('', '## Сотрудники');
  for (const s of staff) L.push(`- ${s.display_name} (${s.role_key}), статус ${s.status}, id ${s.id}${s.description ? ` — ${s.description}` : ''}`);
  L.push('', '## Инициативы');
  if (!initiatives.length) L.push('нет');
  for (const i of initiatives) L.push(`- ${i.title} [${i.type}, ${i.status}]`);
  L.push('', '## Артефакты в рабочей области компании (/workspace)');
  if (!tree.available) L.push(`список недоступен (${tree.reason ?? 'нет данных'})`);
  else if (!tree.items.length) L.push('пусто');
  else for (const f of tree.items.slice(0, 150)) L.push(`- ${f.path} (${f.size} Б, ${f.mtime})`);
  L.push('', '## Открытые внутренние задачи');
  if (!tasks.length) L.push('нет');
  for (const t of tasks.slice(0, 40)) L.push(`- [${t.stage}/${t.status}] ${t.title}; исполнитель: ${t.assigned_agent_name ?? 'не назначен'}; id ${t.id}${t.artifact_paths?.length ? `; артефакты: ${t.artifact_paths.join(', ')}` : ''}`);
  if (skill?.content) L.push('', `## Твой скомпилированный навык (${skill.title}, версия ${skill.version})`, skill.content.slice(0, 12_000));
  const prior = history.filter((m) => !(m.sender_kind === 'person' && m.body === personText && m === history[history.length - 1])).slice(-12);
  L.push('', '## Последние сообщения чата');
  if (!prior.length) L.push('нет');
  for (const m of prior) L.push(`${m.sender_kind === 'person' ? 'Человек' : m.sender_kind === 'agent' ? agent.display_name : 'Система'}: ${m.body}`);
  L.push('', '## Новое сообщение человека', personText, '', 'Ответь на это сообщение.');
  return L.join('\n');
}

/** Stores the agent reply (or a system note on failure) for a finished chat run and attributes its cost. Idempotent. */
async function settleChatRun(deps: Deps, p: { chatId: string; companyId: string; agent: D.AgentRow; runId: string; outcome: RunOutcome }): Promise<D.ChatMessageRow | null> {
  const existing = await D.findChatReplyForRun(deps.db, p.chatId, p.runId);
  if (existing) return existing;
  if (!p.outcome.done) return null;
  await attributeRunCost(deps, {
    runId: p.runId, companyId: p.companyId, agentId: p.agent.id, model: p.outcome.model,
    inputTokens: p.outcome.usage.inputTokens, outputTokens: p.outcome.usage.outputTokens,
  }).catch(() => null);
  const meta = { runStatus: p.outcome.status, usage: p.outcome.usage };
  try {
    if (p.outcome.status === 'finished') {
      return await D.insertChatMessage(deps.db, { chatId: p.chatId, senderKind: 'agent', senderId: p.agent.id, body: p.outcome.text?.trim() || '(сотрудник не дал текстового ответа)', runId: p.runId, metadata: meta });
    }
    return await D.insertChatMessage(deps.db, { chatId: p.chatId, senderKind: 'system', senderId: 'system', body: `Ответ сотрудника не получен: ${p.outcome.failure ?? p.outcome.status}`, runId: p.runId, metadata: meta });
  } catch {
    return (await D.findChatReplyForRun(deps.db, p.chatId, p.runId)) ?? null;
  }
}

/** Settles chat runs that finished after the POST returned `running`. */
async function settlePending(deps: Deps, chatId: string, companyId: string, agent: D.AgentRow): Promise<void> {
  for (const p of await pendingRuns(deps, chatId)) {
    const o = await readRunOutcome(deps, p.runId).catch(() => null);
    if (o?.done) await settleChatRun(deps, { chatId, companyId, agent, runId: p.runId, outcome: o });
  }
}

export function registerChatRoutes(app: Hono<Env>, deps: Deps): void {
  const { db } = deps;

  app.get('/api/v1/companies/:cid/chats', async (c) => {
    const co = await loadCompany(deps, c.get('actor'), c.req.param('cid'));
    const items = await D.listCompanyChats(db, co.id);
    return c.json({ items: items.map((x) => ({ id: x.id, companyId: x.company_id, agentId: x.agent_id, title: x.title, messageCount: num(x.message_count), lastMessageAt: iso(x.last_message_at), updatedAt: iso(x.updated_at) })) });
  });

  const loadThread = async (c: C) => {
    const a = c.get('actor');
    const co = await loadCompany(deps, a, c.req.param('cid') ?? '');
    const ag = await loadCompanyAgent(deps, co.id, c.req.param('aid') ?? '');
    return { a, co, ag };
  };

  app.get('/api/v1/companies/:cid/agents/:aid/chat', async (c) => {
    const { a, co, ag } = await loadThread(c);
    const chat = await D.getOrCreateCompanyChat(db, co.id, ag.id, a.personId ?? null, `${ag.display_name}`);
    await settlePending(deps, chat.id, co.id, ag);
    const messages = await D.listChatMessages(db, chat.id);
    const skill = await D.getAgentActiveSkill(db, ag.id);
    const role = a.role ?? (a.kind === 'owner' ? 'owner' : 'auditor');
    return c.json({
      chat: { id: chat.id, companyId: co.id, agentId: ag.id, title: chat.title, createdAt: iso(chat.created_at), updatedAt: iso(chat.updated_at) },
      agent: { ...agentView(ag), activeSkill: skill ? { versionId: skill.versionId, title: skill.title, version: skill.version } : null },
      company: { id: co.id, name: co.name },
      messages: messages.map(messageView),
      pending: (await pendingRuns(deps, chat.id)).map((p) => ({ runId: p.runId })),
      canWrite: a.kind !== 'agent' && (role === 'owner' || role === 'director') && ag.status === 'active',
    });
  });

  app.post('/api/v1/companies/:cid/agents/:aid/chat/messages', async (c) => {
    const { a, co, ag } = await loadThread(c);
    requireManagerRole(a);
    const b = await body(c);
    const text = str(b.body ?? b.message, 'body').trim();
    if (!text) throw new DomainError('validation', 422, { field: 'body' });
    if (text.length > MAX_MESSAGE_CHARS) throw new DomainError('validation', 422, { field: 'body', maxChars: MAX_MESSAGE_CHARS });
    if (ag.status !== 'active') throw new DomainError('agent.not_active', 409, { id: ag.id, status: ag.status });
    const chat = await D.getOrCreateCompanyChat(db, co.id, ag.id, a.personId ?? null, ag.display_name);
    await settlePending(deps, chat.id, co.id, ag);
    const person = await D.insertChatMessage(db, { chatId: chat.id, senderKind: 'person', senderId: a.id, body: text, metadata: { role: actorTaskKind(a) } });
    const prompt = await buildCompanyContext(deps, co, ag, chat.id, text);
    let run;
    try {
      run = await startAgentRun(deps, {
        agent: ag, company: co, prompt, trigger: 'chat', actorKind: a.kind === 'owner' ? 'owner' : 'observer', actorId: a.id,
        extra: { chatId: chat.id, chatMessageId: person.id },
      });
    } catch (e) {
      const reason = e instanceof DomainError ? e.code : e instanceof Error ? e.message.slice(0, 200) : String(e);
      const sys = await D.insertChatMessage(db, { chatId: chat.id, senderKind: 'system', senderId: 'system', body: `Не удалось запустить сотрудника: ${reason}`, metadata: { error: reason } });
      await audit(db, a, 'chat.message', 'company_chat', chat.id, { companyId: co.id, decision: 'failed', payload: { agentId: ag.id, error: reason } });
      if (e instanceof DomainError && e.status === 409) throw e;
      return c.json({ status: 'failed', chatId: chat.id, message: messageView(person), reply: messageView(sys), error: reason }, 502);
    }
    await db.query('UPDATE company_chat_messages SET run_id = $2 WHERE id = $1', [person.id, run.runId]);
    await audit(db, a, 'chat.message', 'company_chat', chat.id, { companyId: co.id, payload: { agentId: ag.id, runId: run.runId, chars: text.length } });
    const waitMs = typeof b.waitMs === 'number' && Number.isFinite(b.waitMs) ? Math.max(0, Math.min(CHAT_WAIT_MS, b.waitMs)) : CHAT_WAIT_MS;
    const outcome = await waitForRun(deps, run.runId, waitMs);
    const reply = await settleChatRun(deps, { chatId: chat.id, companyId: co.id, agent: ag, runId: run.runId, outcome });
    const personOut = { ...messageView(person), runId: run.runId };
    if (!reply) return c.json({ status: 'running', runId: run.runId, chatId: chat.id, message: personOut }, 202);
    return c.json({ status: reply.sender_kind === 'agent' ? 'completed' : 'failed', runId: run.runId, chatId: chat.id, message: personOut, reply: messageView(reply) }, 201);
  });

  app.post('/api/v1/companies/:cid/agents/:aid/chat/refresh', async (c) => {
    const { co, ag } = await loadThread(c);
    const chat = await D.getOrCreateCompanyChat(db, co.id, ag.id, null, ag.display_name);
    await settlePending(deps, chat.id, co.id, ag);
    const messages = await D.listChatMessages(db, chat.id);
    return c.json({ chatId: chat.id, messages: messages.map(messageView), pending: (await pendingRuns(deps, chat.id)).map((p) => ({ runId: p.runId })) });
  });
}
