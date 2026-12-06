#!/usr/bin/env bash
# NEXFIS - importa o banco de dados (NEXFIS.db) vindo do Windows para o Linux.
#
#   nexfis-importar-dados 'C:\Users\...\AppData\Local\NEXFIS\importar' [--substituir]
#
# A pasta de origem é preparada pelo instalar-linux.ps1 (cópia feita com o serviço do
# Windows parado). O banco é conferido (integridade) e gravado com VACUUM INTO, que gera
# uma cópia consistente. Se já houver um banco no Linux, ele só é substituído com
# --substituir, e antes vira uma cópia de segurança.
set -Eeuo pipefail
umask 077

ORIGEM="${1:?Informe a pasta com o NEXFIS.db exportado}"
SUBSTITUIR="${2:-}"
DADOS=/var/lib/nexfis
NODE=/opt/nexfis/node/bin/node
MONTAGEM=/mnt/nexfis-importar

log() { printf '\n==> %s\n' "$*"; }
falha() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || falha 'execute como root.'
[ -x "$NODE" ] || falha 'Node.js não instalado. Rode setup-linux.sh antes.'

montado=0
trabalho=$(mktemp -d)
limpar() {
    if [ "$montado" -eq 1 ]; then umount "$MONTAGEM" 2>/dev/null || true; fi
    rm -rf "$trabalho"
}
trap limpar EXIT

if [[ "$ORIGEM" =~ ^[A-Za-z]:\\ ]]; then
    mkdir -p "$MONTAGEM"
    mount -t drvfs "$ORIGEM" "$MONTAGEM" -o ro,noexec,nosuid,nodev
    montado=1
    fonte="$MONTAGEM"
else
    fonte="$ORIGEM"
fi
[ -f "$fonte/NEXFIS.db" ] || falha "não encontrei NEXFIS.db em $ORIGEM."

log 'Copiando o banco a importar'
# O arquivo -wal (se existir) contém as últimas gravações e precisa vir junto.
for sufixo in '' '-wal' '-shm'; do
    if [ -f "$fonte/NEXFIS.db$sufixo" ]; then cp "$fonte/NEXFIS.db$sufixo" "$trabalho/"; fi
done
if [ "$montado" -eq 1 ]; then umount "$MONTAGEM"; montado=0; fi
chown -R nexfis:nexfis "$trabalho"
chmod 0700 "$trabalho"

install -d -o nexfis -g nexfis -m 0700 "$DADOS" "$DADOS/backups"
if [ -f "$DADOS/NEXFIS.db" ] && [ "$SUBSTITUIR" != "--substituir" ]; then
    falha "já existe um banco no Linux. Use --substituir para trocá-lo (o atual vira cópia de segurança)."
fi

servico_ativo=0
if [ -d /run/systemd/system ] && systemctl is-active --quiet nexfis.service; then
    servico_ativo=1
    log 'Parando o serviço do Linux'
    systemctl stop nexfis.service
fi

if [ -f "$DADOS/NEXFIS.db" ]; then
    copia="$DADOS/backups/antes-da-importacao-$(date +%Y%m%d-%H%M%S)-$$.db"
    log "Guardando o banco atual do Linux em $copia"
    runuser -u nexfis -- "$NODE" --disable-warning=ExperimentalWarning -e '
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(process.argv[1]);
        db.prepare("VACUUM INTO ?").run(process.argv[2]);
        db.close();' "$DADOS/NEXFIS.db" "$copia"
fi

log 'Conferindo e gravando o banco importado'
runuser -u nexfis -- "$NODE" --disable-warning=ExperimentalWarning -e '
    const fs = require("node:fs");
    const { DatabaseSync } = require("node:sqlite");
    const [origem, destino] = process.argv.slice(1);
    const db = new DatabaseSync(origem);
    const integridade = db.prepare("PRAGMA integrity_check").get().integrity_check;
    if (integridade !== "ok") { console.error("Banco com problema de integridade: " + integridade); process.exit(2); }
    const total = db.prepare("SELECT COUNT(*) AS n FROM validacoes").get().n;
    const temporario = destino + ".importando";
    fs.rmSync(temporario, { force: true });
    db.prepare("VACUUM INTO ?").run(temporario);
    db.close();
    for (const sufixo of ["-wal", "-shm"]) fs.rmSync(destino + sufixo, { force: true });
    fs.renameSync(temporario, destino);
    console.log("Validações importadas: " + total);' "$trabalho/NEXFIS.db" "$DADOS/NEXFIS.db"
chmod 0600 "$DADOS/NEXFIS.db"

if [ "$servico_ativo" -eq 1 ] || { [ -d /run/systemd/system ] && systemctl is-enabled --quiet nexfis.service; }; then
    log 'Iniciando o serviço do Linux'
    systemctl reset-failed nexfis.service 2>/dev/null || true
    systemctl start nexfis.service
    /usr/local/sbin/nexfis-status --rapido || falha 'o NEXFIS não respondeu depois da importação. Veja: journalctl -u nexfis -n 50'
fi
log 'Importação concluída.'
