#!/usr/bin/env bash
# NEXFIS - situação do serviço no Linux.
#   nexfis-status            situação completa com as últimas mensagens do serviço
#   nexfis-status --rapido   só confere se o NEXFIS responde (usado pelos outros scripts)
set -uo pipefail

porta=$(grep -E '^PORT=' /etc/nexfis/nexfis.env 2>/dev/null | cut -d= -f2)
porta=${porta:-4101}
url="http://127.0.0.1:$porta/api/health"

responde() {
    for _ in $(seq 1 20); do
        if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then return 0; fi
        sleep 1
    done
    return 1
}

if [ "${1:-}" = "--rapido" ]; then
    responde
    exit $?
fi

systemctl --no-pager --lines=0 status nexfis.service || true
echo
if responde; then
    echo "NEXFIS respondendo em $url"
    curl -fsS "$url"
    echo
else
    echo "NEXFIS NÃO responde em $url"
fi
echo
echo 'Últimas mensagens do serviço:'
journalctl -u nexfis.service -n 20 --no-pager 2>/dev/null || true
