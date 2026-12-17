# Резервное копирование PostgreSQL и off-box репликация (2.6 + 2.9)

Ежедневный дамп снимается на `vm211` (`uprava-data`) через `uprava-pg-backup.timer` в `03:15 MSK` и автоматически копируется на вторую ВМ `vm214` (`uprava-observe`) с проверкой контрольной суммы SHA-256 на принимающей стороне.

## Пути и хранение

- **Локально (`vm211`):** `/var/lib/uprava-data/backups/` (хранение 14 дней, права `0600`).
- **Off-box (`vm214`):** `/var/backups/uprava-pg-offbox/` (симлинк на диск 50 ГБ: `/var/lib/uprava-observe/backups/uprava-pg-offbox/`, хранение 30 дней, права `0600`).
- Для каждого дампа создаётся пара файлов: `uprava-pg-<YYYYMMDD-HHMMSS>.sql.gz` и `uprava-pg-<YYYYMMDD-HHMMSS>.sql.gz.sha256`.

## Первичная настройка SSH-ключа (`vm211` -> `vm214`)

1. На `vm211` от пользователя `aigent` сгенерировать отдельный ключ без парольной фразы:
   ```bash
   ssh-keygen -t ed25519 -N "" -f /home/aigent/.ssh/id_ed25519_pg_offbox -C "uprava-pg-offbox@vm211"
   chmod 600 /home/aigent/.ssh/id_ed25519_pg_offbox
   ssh-keyscan -H 192.168.33.214 >> /home/aigent/.ssh/known_hosts
   ```
2. Добавить публичный ключ в `/home/aigent/.ssh/authorized_keys` на `vm214` с ограничением источника:
   ```
   from="192.168.33.211" ssh-ed25519 <PUBKEY> uprava-pg-offbox@vm211
   ```
3. На `vm214` создать каталог на диске данных и симлинк:
   ```bash
   mkdir -p /var/lib/uprava-observe/backups/uprava-pg-offbox
   chmod 700 /var/lib/uprava-observe/backups/uprava-pg-offbox
   sudo ln -sfn /var/lib/uprava-observe/backups/uprava-pg-offbox /var/backups/uprava-pg-offbox
   ```

## Установка и ручная проверка

```bash
# На vm211:
install -m 700 deploy/data/backups/run-backup.sh /var/lib/uprava-data/backups/run-backup.sh
sudo install -m 644 deploy/data/backups/uprava-pg-backup.service /etc/systemd/system/uprava-pg-backup.service
sudo install -m 644 deploy/data/backups/uprava-pg-backup.timer /etc/systemd/system/uprava-pg-backup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now uprava-pg-backup.timer
sudo systemctl start uprava-pg-backup.service
sudo journalctl -u uprava-pg-backup.service -n 20 --no-pager
```
