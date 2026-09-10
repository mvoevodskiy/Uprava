# Ansible — Variant A (core + data)

## Hosts

| Inventory | SSH alias | Private IP | Role |
|-----------|-----------|------------|------|
| `uklad-core` | `vm210` | 192.168.33.210 | API (M0) |
| `uklad-data` | `vm211` | 192.168.33.211 | Postgres + Redis |

External DNS (EDGE): `uklad-dev.mp.aaa0.ru` → proxy to `http://192.168.33.210:8000`.

## Prerequisites

- Local: `.venv-ansible` (`python3 -m venv .venv-ansible && .venv-ansible/bin/pip install 'ansible-core>=2.16'`)
- SSH config aliases `vm210` / `vm211` (ProxyJump OK)
- Secrets: `bash infra/scripts/gen-variant-a-secrets.sh` → `secrets/variant-a/secrets.yml` (gitignored)

## Deploy

```bash
cd infra/ansible
../../.venv-ansible/bin/ansible-playbook playbooks/site.yml --tags prep
../../.venv-ansible/bin/ansible-playbook playbooks/site.yml --tags deploy
```

Tags: `prep` | `data` | `core` | `deploy` (= data+core).

## EDGE nginx

Upstream for `uklad-dev.mp.aaa0.ru`:

```nginx
location / {
    proxy_pass http://192.168.33.210:8000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Do not use `127.0.0.1`, public hostname, or HTTPS to upstream. Postgres/Redis stay LAN-only on data.
