import type { ReactNode } from 'react';
import { HStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { useApp } from '../ui';

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
  href?: string;
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="breadcrumb" className="breadcrumbs" data-testid="breadcrumbs">
      <HStack gap={1} vAlign="center" wrap="wrap">
        {items.map((it, idx) => (
          <HStack key={idx} gap={1} vAlign="center">
            {idx > 0 && <Text type="supporting" color="secondary">/</Text>}
            {it.onClick ? (
              <a
                href={it.href ?? '#/'}
                className="entity-link"
                onClick={(e) => { e.preventDefault(); it.onClick?.(); }}
              >
                {it.label}
              </a>
            ) : (
              <Text type="label">{it.label}</Text>
            )}
          </HStack>
        ))}
      </HStack>
    </nav>
  );
}

export function CompanyLink({ id, name, tab, children }: { id: string; name?: string; tab?: string; children?: ReactNode }) {
  const { navPath } = useApp();
  const label = children ?? name ?? id.slice(0, 8);
  const hash = tab ? `#/companies/${encodeURIComponent(id)}/${encodeURIComponent(tab)}` : `#/companies/${encodeURIComponent(id)}`;
  return (
    <a
      href={hash}
      className="entity-link"
      data-testid={`company-link-${id}`}
      onClick={(e) => {
        e.preventDefault();
        if (tab) navPath('companies', id, tab);
        else navPath('companies', id);
      }}
    >
      {label}
    </a>
  );
}

export function AgentLink({ companyId, agentId, name, children }: { companyId: string; agentId: string; name?: string; children?: ReactNode }) {
  const { navPath } = useApp();
  const label = children ?? name ?? agentId.slice(0, 8);
  const hash = `#/companies/${encodeURIComponent(companyId)}/agents/${encodeURIComponent(agentId)}`;
  return (
    <a
      href={hash}
      className="entity-link"
      data-testid={`agent-link-${agentId}`}
      onClick={(e) => {
        e.preventDefault();
        navPath('companies', companyId, 'agents', agentId);
      }}
    >
      {label}
    </a>
  );
}

export function ArtifactLink({ companyId, path, label }: { companyId: string; path: string; label?: string }) {
  const { navPath } = useApp();
  return (
    <a
      href={`#/companies/${encodeURIComponent(companyId)}/artifacts?path=${encodeURIComponent(path)}`}
      className="entity-link entity-link-code"
      onClick={(e) => {
        e.preventDefault();
        location.hash = `/companies/${encodeURIComponent(companyId)}/artifacts?path=${encodeURIComponent(path)}`;
        scrollTo(0, 0);
        void navPath;
      }}
    >
      {label ?? path}
    </a>
  );
}

export function RunLink({ runId, label }: { runId: string; label?: string }) {
  const { navPath } = useApp();
  return (
    <a
      href={`#/audit/run/${encodeURIComponent(runId)}`}
      className="entity-link entity-link-code"
      onClick={(e) => {
        e.preventDefault();
        navPath('audit', 'run', runId);
      }}
    >
      {label ?? runId.slice(0, 10)}
    </a>
  );
}

export function TaskLink({ companyId, taskId, title, children }: { companyId: string; taskId: string; title?: string; children?: ReactNode }) {
  const { navPath } = useApp();
  const label = children ?? title ?? taskId.slice(0, 8);
  const hash = `#/companies/${encodeURIComponent(companyId)}/tasks/${encodeURIComponent(taskId)}`;
  return (
    <a
      href={hash}
      className="entity-link"
      data-testid={`task-link-${taskId}`}
      onClick={(e) => {
        e.preventDefault();
        navPath('companies', companyId, 'tasks', taskId);
      }}
    >
      {label}
    </a>
  );
}
