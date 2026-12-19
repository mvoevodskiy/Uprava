/**
 * Role-based access control for people.
 *  owner      — everything.
 *  director   — companies, initiatives, agents, forge / merge requests, repositories, draft decisions; reads cash and audit.
 *               No constitution changes, no team / invitations, no owner payouts, no global security settings.
 *  accountant — cash desk, bank accounts, statements, reconciliation, payments, payout eligibility, audit.
 *               No users, constitution, agents, forge.
 *  auditor    — read-only.
 */
import type { Actor } from './context';

export type Role = 'owner' | 'director' | 'accountant' | 'auditor';

type Rule = { methods: string[]; re: RegExp };
const m = (methods: string[], re: RegExp): Rule => ({ methods, re });
const W = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** Personal endpoints any signed-in person may use. */
const PERSONAL: Rule[] = [
  m(['POST'], /^\/api\/v1\/auth\/(logout|totp\/verify|password)$/),
  m(['GET', 'POST', 'DELETE'], /^\/api\/v1\/auth\/(sessions|totp)(\/.*)?$/),
  m(W, /^\/api\/v1\/(settings\/me\/|i18n\/me\/)/),
];

const DIRECTOR: Rule[] = [
  m(['POST', 'PATCH'], /^\/api\/v1\/companies(\/[^/]+)?$/),
  m(['POST', 'PATCH'], /^\/api\/v1\/initiatives(\/[^/]+)?$/),
  m(['POST', 'PATCH', 'DELETE'], /^\/api\/v1\/agents(\/.*)?$/),
  m(['POST', 'PUT', 'PATCH', 'DELETE'], /^\/api\/v1\/providers(\/.*)?$/),
  m(['POST', 'PATCH'], /^\/api\/v1\/repos(\/[^/]+)?$/),
  m(['POST', 'PATCH'], /^\/api\/v1\/repos\/[^/]+\/forge(\/check)?$/),
  m(['POST'], /^\/api\/v1\/repos\/[^/]+\/merge-requests(\/[^/]+\/merge)?$/),
  m(['POST'], /^\/api\/v1\/forge\/merges\/[^/]+\/dispatch$/),
  m(['POST'], /^\/api\/v1\/runs(\/[^/]+\/cancel)?$/),
  m(['POST'], /^\/api\/v1\/skills(\/.*)?$/),
  m(['POST'], /^\/api\/v1\/agents\/[^/]+\/skill$/),
  // Company management: chats with employees, artifact reviews, internal tasks.
  m(['POST'], /^\/api\/v1\/companies\/[^/]+\/(agents\/[^/]+\/chat\/(messages|refresh)|artifacts\/review|tasks(\/[^/]+\/(handoff|comments))?)$/),
  m(['PATCH'], /^\/api\/v1\/companies\/[^/]+\/tasks\/[^/]+$/),
  m(['GET'], /^\/api\/v1\/(audit(\/verify)?|runs(\/[^/]+)?|settings\/history|i18n\/audit)$/),
  m(['GET'], /^\/api\/v1\/repos\/[^/]+\/forge\/(deliveries|projects)$/),
  m(['GET'], /^\/api\/v1\/bank\/(config|accounts|operations|payments(\/[^/]+)?|invoices|reconciliation\/status)$/),
  m(['GET'], /^\/api\/v1\/telegram\/(status|digest\/preview)$/),
];

const ACCOUNTANT: Rule[] = [
  m(['POST'], /^\/api\/v1\/bank\/(statement\/sync|imports|payments|payments\/[^/]+\/(send|refresh)|invoices|invoices\/[^/]+\/refresh|reconciliation\/run)$/),
  m(['POST'], /^\/api\/v1\/treasury\/(invoices|webhooks\/tbank\/simulate)$/),
  m(['POST', 'PUT', 'DELETE'], /^\/api\/v1\/kassa\/(ledger|limits)(\/.*)?$/),
  m(['GET'], /^\/api\/v1\/bank\/(config|accounts|operations|payments(\/[^/]+)?|invoices|reconciliation\/status)$/),
  m(['GET'], /^\/api\/v1\/treasury\/payouts\/eligibility$/),
  m(['GET'], /^\/api\/v1\/(audit(\/verify)?|runs(\/[^/]+)?|settings\/history)$/),
];

const AUDITOR: Rule[] = [
  m(['GET'], /^\/api\/v1\/(audit(\/verify)?|runs(\/[^/]+)?|settings\/history|i18n\/audit)$/),
  m(['GET'], /^\/api\/v1\/bank\/(config|accounts|operations|payments(\/[^/]+)?|invoices|reconciliation\/status)$/),
  m(['GET'], /^\/api\/v1\/repos\/[^/]+\/forge\/deliveries$/),
];

const hit = (rules: Rule[], method: string, path: string) => rules.some((r) => r.methods.includes(method) && r.re.test(path));

export const isPersonal = (method: string, path: string) => hit(PERSONAL, method, path);

/** Whether a non-owner role may reach an endpoint that is otherwise owner-only (requireOwner / owner-only reads). */
export function roleAllows(role: Role, method: string, path: string): boolean {
  if (role === 'owner') return true;
  if (isPersonal(method, path)) return true;
  if (role === 'director') return hit(DIRECTOR, method, path);
  if (role === 'accountant') return hit(ACCOUNTANT, method, path);
  return hit(AUDITOR, method, path);
}

/** Mutations a role may never perform even when the handler has no owner check. */
export function mutationDenied(a: Actor, method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const role = a.role ?? (a.kind === 'owner' ? 'owner' : 'auditor');
  if (role === 'owner' || a.kind === 'agent') return false;
  if (isPersonal(method, path)) return false;
  if (role === 'auditor') return true;
  return !roleAllows(role, method, path);
}

/** Reads the accountant role may not perform: forge routes and repository merge requests. */
export function readDenied(a: Actor, method: string, path: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const role = a.role ?? (a.kind === 'owner' ? 'owner' : 'auditor');
  if (role !== 'accountant') return false;
  return /^\/api\/v1\/forge(\/|$)/.test(path) || /^\/api\/v1\/forges$/.test(path)
    || /^\/api\/v1\/repos\/[^/]+\/(merge-requests|merges|forge)(\/|$)/.test(path);
}
