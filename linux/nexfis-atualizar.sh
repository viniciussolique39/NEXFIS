#!/usr/bin/env bash
# NEXFIS - instala/atualiza o código do sistema no Linux a partir da pasta do Windows.
#
#   nexfis-atualizar 'C:\NEXFIS\sistema'
#
# Monta a pasta do Windows somente para leitura, copia o código, instala as bibliotecas,
# RODA OS TESTES como o usuário do serviço e só então troca a versão em uso.
# Se os testes falharem ou o serviço não responder, a versão anterior continua/volta.
set -Eeuo pipefail

ORIGEM="${1:?Informe a pasta do código, por exemplo C:\\NEXFIS\\sistema}"
DESTINO=/opt/nexfis/sistema
NOVO=/opt/nexfis/sistema.novo
ANTERIOR=/opt/nexfis/sistema.anterior
NODE_BIN=/opt/nexfis/node/bin
MONTAGEM=/mnt/nexfis-origem

log() { printf '\n==> %s\n' "$*"; }
falha() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || falha 'execute como root.'
[ -x "$NODE_BIN/node" ] || falha 'Node.js não instalado. Rode setup-linux.sh antes.'
export PATH="$NODE_BIN:$PATH"

montado=0
limpar() {
    if [ "$montado" -eq 1 ]; then umount "$MONTAGEM" 2>/dev/null || true; fi
}
trap limpar EXIT

# Aceita um caminho do Windows (C:\...) ou, para testes, uma pasta Linux.
if [[ "$ORIGEM" =~ ^[A-Za-z]:\\ ]]; then
    mkdir -p "$MONTAGEM"
    mount -t drvfs "$ORIGEM" "$MONTAGEM" -o ro,noexec,nosuid,nodev
    montado=1
    fonte="$MONTAGEM"
else
    fonte="$ORIGEM"
fi
[ -f "$fonte/server.js" ] && [ -f "$fonte/package-lock.json" ] || falha "não encontrei o NEXFIS em $ORIGEM."

log 'Copiando o código'
rm -rf "$NOVO"
mkdir -p "$NOVO"
rsync -a --delete --no-owner --no-group \
    --exclude node_modules --exclude daemon --exclude data --exclude '.prettierrc.json' \
    "$fonte/" "$NOVO/"
limpar
montado=0

log 'Instalando as bibliotecas (npm ci)'
(cd "$NOVO" && npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --loglevel=error)
chown -R root:root "$NOVO"
chmod -R u+rwX,go+rX,go-w "$NOVO"
# O 7za que acompanha o pacote 7zip-bin vem sem permissão de execução (reserva do 7-Zip do sistema).
if [ -f "$NOVO/node_modules/7zip-bin/linux/x64/7za" ]; then chmod 0755 "$NOVO/node_modules/7zip-bin/linux/x64/7za"; fi

log 'Rodando os testes como o usuário do serviço (código somente leitura)'
casa=$(mktemp -d)
chown nexfis:nexfis "$casa"
if ! (cd "$NOVO" && runuser -u nexfis -- env HOME="$casa" PATH="$PATH" TZ=America/Cuiaba \
    node --disable-warning=ExperimentalWarning --test 'test/*.test.cjs' > "$casa/testes.log" 2>&1); then
    tail -n 40 "$casa/testes.log" >&2
    rm -rf "$casa"
    falha 'os testes falharam. Nada foi trocado: a versão em uso continua a mesma.'
fi
grep -E '^# (pass|fail|skipped)' "$casa/testes.log" || true
rm -rf "$casa"

log 'Trocando a versão em uso'
rm -rf "$ANTERIOR"
if [ -d "$DESTINO" ]; then mv "$DESTINO" "$ANTERIOR"; fi
mv "$NOVO" "$DESTINO"

if [ ! -d /run/systemd/system ]; then
    log 'Código instalado. O serviço inicia quando o systemd estiver ativo.'
    exit 0
fi
systemctl reset-failed nexfis.service 2>/dev/null || true
systemctl restart nexfis.service
if /usr/local/sbin/nexfis-status --rapido; then
    log 'Atualização concluída.'
    exit 0
fi
if [ -d "$ANTERIOR" ]; then
    printf '\nO NEXFIS não respondeu com a versão nova. Voltando para a anterior...\n' >&2
    rm -rf "$NOVO"
    mv "$DESTINO" "$NOVO"
    mv "$ANTERIOR" "$DESTINO"
    systemctl restart nexfis.service
fi
falha 'a versão nova não respondeu e foi desfeita. Veja: journalctl -u nexfis -n 50'
