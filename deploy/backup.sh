#!/usr/bin/env bash
# Nightly backup: the database and the photo folder, encrypted, into ./backups/.
# Example cron (2:30 every night): 30 2 * * * cd /path/to/bell-space/deploy && ./backup.sh
#
# Backups hold student chats, so they are encrypted to a public key whose private key
# BUSD IT keeps OFF this server (security audit S1.7). Set ONE of these in deploy/.env:
#   BACKUP_AGE_RECIPIENT=age1...        (age: https://age-encryption.org, `age-keygen -o key.txt`)
#   BACKUP_GPG_RECIPIENT=<key id/email> (gpg: the public key imported on this server)
# Optional: BACKUP_COPY_DIR=/mnt/backup-share  (a second copy on another machine or share)
# Local testing only: BACKUP_ALLOW_PLAINTEXT=1 keeps unencrypted files (still private: 600).
#
# Restore: decrypt with the private key, then
#   age -d -i key.txt db_<stamp>.dump.age > db.dump      (or: gpg -d db_<stamp>.dump.gpg > db.dump)
#   createdb, then pg_restore -U bellspace -d <db> --no-owner < db.dump
# Test a restore every month (docs/security.md).
# pipefail: a failed pg_dump inside a pipe stops the backup (encrypted output is never empty).
set -euo pipefail
umask 077
# Git Bash on Windows rewrites paths like /data into Windows paths; keep them as written.
export MSYS_NO_PATHCONV=1

# Settings from deploy/.env (the same file docker compose reads).
if [ -f .env ]; then
  for k in BACKUP_AGE_RECIPIENT BACKUP_GPG_RECIPIENT BACKUP_COPY_DIR BACKUP_ALLOW_PLAINTEXT; do
    v=$(sed -n "s/^$k=//p" .env | tail -1)
    eval "cur=\${$k:-}"
    if [ -n "$v" ] && [ -z "$cur" ]; then export "$k=$v"; fi
  done
fi

if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  command -v age >/dev/null || { echo "BACKUP_AGE_RECIPIENT is set but 'age' is not installed." >&2; exit 1; }
  ext=.age; encrypt() { age -r "$BACKUP_AGE_RECIPIENT"; }
elif [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  command -v gpg >/dev/null || { echo "BACKUP_GPG_RECIPIENT is set but 'gpg' is not installed." >&2; exit 1; }
  ext=.gpg; encrypt() { gpg --batch --yes --quiet --trust-model always --encrypt --recipient "$BACKUP_GPG_RECIPIENT"; }
elif [ "${BACKUP_ALLOW_PLAINTEXT:-}" = "1" ]; then
  echo "Warning: backups are NOT encrypted (BACKUP_ALLOW_PLAINTEXT=1). Use only for local testing." >&2
  ext=; encrypt() { cat; }
else
  echo "Backups contain student chats and must be encrypted." >&2
  echo "Set BACKUP_AGE_RECIPIENT or BACKUP_GPG_RECIPIENT in deploy/.env (see the top of this script)." >&2
  exit 1
fi

stamp=$(date +%Y-%m-%d_%H%M)
mkdir -p backups
chmod 700 backups

# A failed run never leaves a partial backup behind.
done_ok=0
db=; photos=
trap 'if [ "$done_ok" != 1 ]; then rm -f "$db" "$photos"; fi' EXIT

db="backups/db_$stamp.dump$ext"
docker compose exec -T db pg_dump -U bellspace -d bellspace -Fc | encrypt > "$db"

photos="backups/photos_$stamp.tgz$ext"
docker compose exec -T server sh -c 'mkdir -p /data/photos && tar -czf - -C /data photos' | encrypt > "$photos"

# A backup that is empty is a failed backup: stop with an error instead of keeping it.
for f in "$db" "$photos"; do
  if [ ! -s "$f" ]; then echo "Backup failed: $f is empty" >&2; rm -f "$f"; exit 1; fi
done

if [ -n "${BACKUP_COPY_DIR:-}" ]; then
  mkdir -p "$BACKUP_COPY_DIR"
  cp "$db" "$photos" "$BACKUP_COPY_DIR"/
fi

done_ok=1

# Keep 30 days.
find backups -type f -mtime +30 -delete
echo "Backup written: $db ($(wc -c < "$db") bytes), $photos ($(wc -c < "$photos") bytes)${BACKUP_COPY_DIR:+, copied to $BACKUP_COPY_DIR}"
