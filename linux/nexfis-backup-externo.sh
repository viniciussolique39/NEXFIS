#!/usr/bin/env bash
# NEXFIS - backup criptografado do banco para pastas fora do Linux (OneDrive, pendrive, HD).
#
#   nexfis-backup-externo 'C:\Users\...\OneDrive\NEXFIS-backups' ['E:\NEXFIS-backups' ...]
#
# Gera uma cópia consistente do banco (VACUUM INTO), compacta em 7z com AES-256 e senha
# (inclusive os nomes dos arquivos), confere o arquivo e grava em cada destino.
# Mantém os 14 backups mais recentes em cada destino.
set -Eeuo pipefail
umask 077

SENHA_ARQUIVO=/etc/nexfis/backup.senha
DADOS=/var/lib/nexfis
NODE=/opt/nexfis/node/bin/node
MANTER=14

log() { printf '%s\n' "$*"; }
falha() { printf 'ERRO: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || falha 'execute como root.'
[ "$#" -ge 1 ] || falha 'informe ao menos uma pasta de destino.'
[ -s "$SENHA_ARQUIVO" ] || falha 'a senha dos backups ainda não foi criada (nexfis-backup-senha).'
[ -f "$DADOS/NEXFIS.db" ] || falha "não há banco em $DADOS."

trabalho=$(mktemp -d)
montagem=$(mktemp -d)
montado=0
limpar() {
    if [ "$montado" -eq 1 ]; then umount "$montagem" 2>/dev/null || true; fi
    rmdir "$montagem" 2>/dev/null || true
    rm -rf "$trabalho"
}
trap limpar EXIT

# 1. Cópia consistente, feita pelo usuário do serviço (dono do banco).
chown nexfis:nexfis "$trabalho"
runuser -u nexfis -- "$NODE" --disable-warning=ExperimentalWarning -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    db.prepare("VACUUM INTO ?").run(process.argv[2]);
    db.close();' "$DADOS/NEXFIS.db" "$trabalho/NEXFIS.db"

# 2. Compactação com AES-256 (-mhe=on também cifra os nomes dos arquivos) e conferência.
nome="NEXFIS-backup-$(date +%Y%m%d-%H%M%S).7z"
senha=$(cat "$SENHA_ARQUIVO")
(cd "$trabalho" && /usr/bin/7z a -t7z -mhe=on -mx=5 -bso0 -bsp0 "-p$senha" "$nome" NEXFIS.db)
/usr/bin/7z t -bso0 -bsp0 "-p$senha" "$trabalho/$nome" || falha 'o backup gerado não passou na conferência.'
rm -f "$trabalho/NEXFIS.db"
tamanho=$(du -h "$trabalho/$nome" | cut -f1)

# 3. Gravação em cada destino (os ausentes, como um pendrive desconectado, são pulados).
gravados=0
for destino in "$@"; do
    if [[ "$destino" =~ ^[A-Za-z]:\\ ]]; then
        if ! mount -t drvfs "$destino" "$montagem" -o rw,noexec,nosuid,nodev 2>/dev/null; then
            log "Pulado (pasta indisponível): $destino"
            continue
        fi
        montado=1
        pasta="$montagem"
    else
        [ -d "$destino" ] || { log "Pulado (pasta indisponível): $destino"; continue; }
        pasta="$destino"
    fi
    cp "$trabalho/$nome" "$pasta/$nome.parcial"
    mv "$pasta/$nome.parcial" "$pasta/$nome"
    # Rotação: apaga só backups do NEXFIS além dos 14 mais recentes.
    mapfile -t antigos < <(find "$pasta" -maxdepth 1 -type f -name 'NEXFIS-backup-*.7z' -printf '%f\n' | sort -r | tail -n "+$((MANTER + 1))")
    for antigo in "${antigos[@]}"; do rm -f "${pasta:?}/$antigo"; done
    rm -f "$pasta"/NEXFIS-backup-*.7z.parcial
    log "Gravado: $destino\\$nome ($tamanho)"
    gravados=$((gravados + 1))
    if [ "$montado" -eq 1 ]; then umount "$montagem"; montado=0; fi
done

[ "$gravados" -gt 0 ] || falha 'nenhum destino disponível; o backup não foi gravado.'
log "Backup concluído em $gravados destino(s)."
