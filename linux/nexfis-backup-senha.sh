#!/usr/bin/env bash
# NEXFIS - cria a senha dos backups criptografados (uma única vez).
#
#   nexfis-backup-senha            cria a senha e mostra UMA vez (se ainda não existir)
#   nexfis-backup-senha --nova     troca a senha (backups antigos continuam com a senha antiga)
#
# A senha fica em /etc/nexfis/backup.senha, legível só pelo root deste Linux.
# GUARDE UMA CÓPIA FORA DO COMPUTADOR: sem ela, nenhum backup pode ser aberto.
set -Eeuo pipefail
umask 077
ARQUIVO=/etc/nexfis/backup.senha
[ "$(id -u)" -eq 0 ] || { echo 'Execute como root.' >&2; exit 1; }

if [ -s "$ARQUIVO" ] && [ "${1:-}" != "--nova" ]; then
    echo 'A senha dos backups já existe e não é mostrada de novo.'
    echo 'Para criar outra (os backups antigos continuam com a senha antiga): nexfis-backup-senha --nova'
    exit 2
fi
install -d -o root -g root -m 0755 /etc/nexfis
# 24 caracteres aleatórios, sem caracteres parecidos (0/O, 1/l/I), em grupos de 4 para facilitar anotar.
senha=$(tr -dc 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789' < /dev/urandom | head -c 24 || true)
[ "${#senha}" -eq 24 ] || { echo 'Falha ao gerar a senha.' >&2; exit 1; }
# Os hífens fazem parte da senha: é exatamente o que se digita no 7-Zip.
senha="${senha:0:4}-${senha:4:4}-${senha:8:4}-${senha:12:4}-${senha:16:4}-${senha:20:4}"
printf '%s' "$senha" > "$ARQUIVO"
chmod 0600 "$ARQUIVO"
echo "$senha"
