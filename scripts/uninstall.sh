#!/usr/bin/env bash
set -euo pipefail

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

echo "Uninstalled Cinnamon Connect."
echo "Note: Your config and paired certificates remain in ~/.config/cinnamon-connect/"
