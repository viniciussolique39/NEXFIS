#!/usr/bin/env bash
# NEXFIS - muda a porta do serviço no Linux e reinicia.
#   nexfis-porta 4100   (definitivo)    nexfis-porta 4101   (teste em paralelo)
set -Eeuo pipefail
porta="${1:?Informe a porta: 4100 ou 4101}"
[[ "$porta" =~ ^41(00|01)$ ]] || { echo 'Use 4100 ou 4101.' >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo 'Execute como root.' >&2; exit 1; }
sed -i -E "s/^PORT=.*/PORT=$porta/" /etc/nexfis/nexfis.env
systemctl reset-failed nexfis.service 2>/dev/null || true
systemctl restart nexfis.service
if /usr/local/sbin/nexfis-status --rapido; then
    echo "NEXFIS respondendo na porta $porta."
else
    echo "NEXFIS não respondeu na porta $porta. Veja: journalctl -u nexfis -n 50" >&2
    exit 1
fi
