#!/usr/bin/env bash
# NEXFIS - restaura um backup criptografado (.7z) gerado pelo nexfis-backup-externo.
#
#   nexfis-restaurar-backup 'C:\...\NEXFIS-backups\NEXFIS-backup-20261205-200000.7z'
#
# A senha é lida da entrada padrão (uma linha). Se vier vazia, usa a senha deste Linux.
# O banco atual vira cópia de segurança antes da troca (ver nexfis-importar-dados).
set -Eeuo pipefail
umask 077

ARQUIVO="${1:?Informe o arquivo .7z do backup}"
SENHA_ARQUIVO=/etc/nexfis/backup.senha
falha() { printf 'ERRO: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || falha 'execute como root.'

senha=''
if [ ! -t 0 ]; then IFS= read -r senha || true; fi
senha="${senha%$'\r'}"
if [ -z "$senha" ]; then
    [ -s "$SENHA_ARQUIVO" ] || falha 'informe a senha do backup.'
    senha=$(cat "$SENHA_ARQUIVO")
fi

trabalho=$(mktemp -d)
montagem=$(mktemp -d)
montado=0
limpar() {
    if [ "$montado" -eq 1 ]; then umount "$montagem" 2>/dev/null || true; fi
    rmdir "$montagem" 2>/dev/null || true
    rm -rf "$trabalho"
}
trap limpar EXIT

if [[ "$ARQUIVO" =~ ^([A-Za-z]:\\.*)\\([^\\]+)$ ]]; then
    mount -t drvfs "${BASH_REMATCH[1]}" "$montagem" -o ro,noexec,nosuid,nodev
    montado=1
    origem="$montagem/${BASH_REMATCH[2]}"
else
    origem="$ARQUIVO"
fi
[ -f "$origem" ] || falha "arquivo não encontrado: $ARQUIVO"

/usr/bin/7z x -bso0 -bsp0 "-p$senha" "-o$trabalho" "$origem" NEXFIS.db >/dev/null 2>&1 \
    || falha 'não foi possível abrir o backup: senha incorreta ou arquivo danificado.'
[ -f "$trabalho/NEXFIS.db" ] || falha 'o backup não contém NEXFIS.db.'
if [ "$montado" -eq 1 ]; then umount "$montagem"; montado=0; fi

/usr/local/sbin/nexfis-importar-dados "$trabalho" --substituir
