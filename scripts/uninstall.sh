#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOVE_FIREWALL=1
for arg in "$@"; do
    case "${arg}" in
        --no-firewall)
            REMOVE_FIREWALL=0
            ;;
    esac
done

APPLET_DEST="${HOME}/.local/share/cinnamon/applets/cinnamon-connect@tylerlmelton"
DBUS_SERVICE="${HOME}/.local/share/dbus-1/services/org.cinnamon.Connect.service"
NEMO_ACTION="${HOME}/.local/share/nemo/actions/cinnamon-connect-send.nemo_action"
SYSTEMD_UNIT="${HOME}/.config/systemd/user/cinnamon-connect.service"
AUTOSTART_FILE="${HOME}/.config/autostart/cinnamon-connect.desktop"

if command -v systemctl >/dev/null 2>&1; then
    systemctl --user disable --now cinnamon-connect.service 2>/dev/null || true
fi

rm -rf "${APPLET_DEST}"
rm -f "${DBUS_SERVICE}" "${NEMO_ACTION}" "${SYSTEMD_UNIT}" "${AUTOSTART_FILE}"

if command -v systemctl >/dev/null 2>&1; then
    systemctl --user daemon-reload 2>/dev/null || true
fi

if [[ "${REMOVE_FIREWALL}" -eq 1 ]]; then
    if command -v firewall-cmd >/dev/null 2>&1 || command -v ufw >/dev/null 2>&1; then
        if [[ -x "${ROOT_DIR}/scripts/setup-firewall.sh" ]]; then
            "${ROOT_DIR}/scripts/setup-firewall.sh" remove || true
        elif command -v cinnamon-connect-firewall >/dev/null 2>&1; then
            cinnamon-connect-firewall remove || true
        fi
    fi
fi

echo "Uninstalled Cinnamon Connect."
echo "Note: Your config and paired certificates remain in ~/.config/cinnamon-connect/"
