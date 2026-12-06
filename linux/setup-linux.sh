#!/usr/bin/env bash
# NEXFIS - prepara o Linux exclusivo do NEXFIS (Ubuntu 24.04 no WSL2).
# Executado pelo instalar-linux.ps1, como root, na primeira criação e para reparos.
# Pode ser executado de novo sem problemas (idempotente).
#
#   setup-linux.sh <pasta com os arquivos desta pasta linux> [fuso horário]
set -Eeuo pipefail

ORIGEM="${1:?Informe a pasta com os arquivos de instalação}"
FUSO="${2:-America/Cuiaba}"
NODE_LINHA="22"          # versão principal do Node.js (o NEXFIS exige 22.13 ou superior)
NODE_DIR=/opt/nexfis/node

log() { printf '\n==> %s\n' "$*"; }
falha() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }
trap 'falha "o comando da linha $LINENO falhou."' ERR

[ "$(id -u)" -eq 0 ] || falha 'execute como root.'
# shellcheck disable=SC1091
. /etc/os-release
[ "${VERSION_ID:-}" = "24.04" ] || falha "esperado Ubuntu 24.04, encontrado ${PRETTY_NAME:-desconhecido}."
for arquivo in nexfis.service nexfis.env wsl.conf nexfis-atualizar.sh nexfis-importar-dados.sh nexfis-status.sh nexfis-porta.sh \
    nexfis-backup-senha.sh nexfis-backup-externo.sh nexfis-restaurar-backup.sh; do
    [ -f "$ORIGEM/$arquivo" ] || falha "arquivo ausente: $ORIGEM/$arquivo"
done
[ -e "/usr/share/zoneinfo/$FUSO" ] || falha "fuso horário desconhecido: $FUSO"

log 'Atualizando o Ubuntu e instalando os pacotes necessários'
export DEBIAN_FRONTEND=noninteractive
# O suporte a RAR (7zip-rar) fica no componente multiverse do Ubuntu.
if [ -f /etc/apt/sources.list.d/ubuntu.sources ] && ! grep -q multiverse /etc/apt/sources.list.d/ubuntu.sources; then
    sed -i -E 's/^(Components:.*)$/\1 multiverse/' /etc/apt/sources.list.d/ubuntu.sources
fi
apt-get update -q
apt-get upgrade -y -q
apt-get install -y -q --no-install-recommends ca-certificates curl xz-utils rsync 7zip 7zip-rar unattended-upgrades tzdata
codecs=$(/usr/bin/7z i 2>/dev/null || true)
grep -q 'Rar5' <<< "$codecs" || falha 'o 7-Zip instalado não lê RAR.'

log 'Ativando atualizações automáticas de segurança'
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

log "Instalando o Node.js $NODE_LINHA (oficial, com verificação SHA-256)"
precisa_node=1
if [ -x "$NODE_DIR/bin/node" ]; then
    versao=$("$NODE_DIR/bin/node" -p 'process.versions.node')
    IFS=. read -r maior menor _ <<< "$versao"
    if [ "$maior" -eq "$NODE_LINHA" ] && [ "$menor" -ge 13 ]; then precisa_node=0; fi
fi
if [ "$precisa_node" -eq 1 ]; then
    tmp=$(mktemp -d)
    base="https://nodejs.org/dist/latest-v${NODE_LINHA}.x"
    curl -fsSL --proto '=https' --tlsv1.2 "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
    pacote=$(grep -m 1 -oE "node-v${NODE_LINHA}\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz" "$tmp/SHASUMS256.txt" || true)
    [ -n "$pacote" ] || falha 'não encontrei o pacote do Node.js na lista oficial.'
    curl -fsSL --proto '=https' --tlsv1.2 "$base/$pacote" -o "$tmp/$pacote"
    (cd "$tmp" && grep " $pacote\$" SHASUMS256.txt | sha256sum -c --status) || falha 'o Node.js baixado não confere com o SHA-256 oficial.'
    rm -rf "$NODE_DIR.novo"
    mkdir -p "$NODE_DIR.novo"
    tar -xJf "$tmp/$pacote" -C "$NODE_DIR.novo" --strip-components=1 --no-same-owner
    rm -rf "$NODE_DIR"
    mv "$NODE_DIR.novo" "$NODE_DIR"
    rm -rf "$tmp"
fi
"$NODE_DIR/bin/node" -e 'const [a,b]=process.versions.node.split(".").map(Number); if (a<22||(a===22&&b<13)) process.exit(1)' \
    || falha 'versão do Node.js abaixo de 22.13.'
echo "Node.js $("$NODE_DIR/bin/node" -v)"

log 'Criando o usuário sem privilégios do serviço'
if ! id nexfis >/dev/null 2>&1; then
    useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin nexfis
fi

log 'Criando pastas e instalando arquivos'
install -d -o root -g root -m 0755 /opt/nexfis /etc/nexfis
install -d -o nexfis -g nexfis -m 0700 /var/lib/nexfis
# A configuração existente é preservada (porta, endereço); só o fuso é atualizado.
if [ ! -f /etc/nexfis/nexfis.env ]; then install -o root -g root -m 0644 "$ORIGEM/nexfis.env" /etc/nexfis/nexfis.env; fi
sed -i -E "s|^TZ=.*|TZ=$FUSO|" /etc/nexfis/nexfis.env
install -o root -g root -m 0644 "$ORIGEM/nexfis.service" /etc/systemd/system/nexfis.service
for comando in atualizar importar-dados status porta backup-senha backup-externo restaurar-backup; do
    install -o root -g root -m 0755 "$ORIGEM/nexfis-$comando.sh" "/usr/local/sbin/nexfis-$comando"
done
ln -sf "/usr/share/zoneinfo/$FUSO" /etc/localtime
echo "$FUSO" > /etc/timezone

log 'Isolando o Linux do Windows (vale após reiniciar a distribuição)'
install -o root -g root -m 0644 "$ORIGEM/wsl.conf" /etc/wsl.conf

log 'Habilitando o serviço'
systemctl enable nexfis.service >/dev/null 2>&1 || ln -sf /etc/systemd/system/nexfis.service /etc/systemd/system/multi-user.target.wants/nexfis.service
if [ -d /run/systemd/system ]; then systemctl daemon-reload; fi

log 'Linux do NEXFIS preparado.'
