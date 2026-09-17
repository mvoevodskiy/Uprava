# EDGE cutover: uklad-dev → uprava-dev

Owner-managed host (`mp.aaa0.ru`, ADR-011). Ansible/SSH jump user has no shell on EDGE.

## 1. DNS

Create record (same target as existing `uklad-dev`):

| Name | Type | Target |
|------|------|--------|
| `uprava-dev.mp.aaa0.ru` | CNAME | `mp.aaa0.ru.` |

(or A → `95.31.214.148`)

Keep `uklad-dev.mp.aaa0.ru` until redirect is verified.

## 2. TLS

```bash
sudo certbot certonly --nginx -d uprava-dev.mp.aaa0.ru
# optional dual-name cert:
# sudo certbot certonly --nginx -d uprava-dev.mp.aaa0.ru -d uklad-dev.mp.aaa0.ru
```

## 3. nginx

Install [`uprava-dev.conf`](uprava-dev.conf) into sites-enabled (adjust cert paths if needed), then:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

[`uklad-dev-redirect.conf`](uklad-dev-redirect.conf) keeps the old name as a 301 to the new one for a transition period.

## 4. Smoke

```bash
curl -fsS https://uprava-dev.mp.aaa0.ru/health/live
curl -fsS https://uprava-dev.mp.aaa0.ru/health/ready
curl -fsS https://uprava-dev.mp.aaa0.ru/version   # expect "service":"uprava"
curl -fsSI https://uklad-dev.mp.aaa0.ru/version  # expect 301 → uprava-dev
```

Upstream is unchanged: `http://192.168.33.210:8000`.
