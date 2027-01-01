#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPLET_UUID="cinnamon-connect@tylerlmelton"
APPLET_DEST="${HOME}/.local/share/cinnamon/applets/${APPLET_UUID}"
DBUS_DIR="${HOME}/.local/share/dbus-1/services"
NEMO_ACTIONS_DIR="${HOME}/.local/share/nemo/actions"
SYSTEMD_USER_DIR="${HOME}/.config/systemd/user"
AUTOSTART_DIR="${HOME}/.config/autostart"

CONFIGURE_FIREWALL=1
for arg in "$@"; do
    case "${arg}" in
        --no-firewall)
            CONFIGURE_FIREWALL=0
            ;;
    esac
done

chmod +x "${ROOT_DIR}/service/daemon.js" "${ROOT_DIR}/scripts/send-to-device.js" "${ROOT_DIR}/scripts/setup-firewall.sh"

# 1. Symlink Cinnamon Applet
mkdir -p "$(dirname "${APPLET_DEST}")"
ln -sfn "${ROOT_DIR}/applet/${APPLET_UUID}" "${APPLET_DEST}"
echo "Linked applet -> ${APPLET_DEST}"

# 2. Install D-Bus activation service
mkdir -p "${DBUS_DIR}"
sed "s|@DAEMON_PATH@|${ROOT_DIR}/service/daemon.js|g" \
    "${ROOT_DIR}/data/org.cinnamon.Connect.service.in" \
    > "${DBUS_DIR}/org.cinnamon.Connect.service"
echo "Installed D-Bus service -> ${DBUS_DIR}/org.cinnamon.Connect.service"

# 3. Install Nemo right-click action
mkdir -p "${NEMO_ACTIONS_DIR}"
sed "s|@SEND_SCRIPT@|${ROOT_DIR}/scripts/send-to-device.js|g" \
    "${ROOT_DIR}/data/cinnamon-connect-send.nemo_action.in" \
    > "${NEMO_ACTIONS_DIR}/cinnamon-connect-send.nemo_action"
echo "Installed Nemo action -> ${NEMO_ACTIONS_DIR}/cinnamon-connect-send.nemo_action"

# 4. Install and enable systemd user service
mkdir -p "${SYSTEMD_USER_DIR}"
sed "s|@DAEMON_PATH@|${ROOT_DIR}/service/daemon.js|g" \
    "${ROOT_DIR}/data/cinnamon-connect.service.in" \
    > "${SYSTEMD_USER_DIR}/cinnamon-connect.service"
echo "Installed systemd user service -> ${SYSTEMD_USER_DIR}/cinnamon-connect.service"

# 5. Install XDG autostart entry (runs inside Cinnamon's X11 session)
mkdir -p "${AUTOSTART_DIR}"
sed "s|@DAEMON_PATH@|${ROOT_DIR}/service/daemon.js|g" \
    "${ROOT_DIR}/data/cinnamon-connect.desktop.in" \
    > "${AUTOSTART_DIR}/cinnamon-connect.desktop"
echo "Installed XDG autostart -> ${AUTOSTART_DIR}/cinnamon-connect.desktop"

if command -v systemctl >/dev/null 2>&1; then
    systemctl --user daemon-reload
    systemctl --user enable --now cinnamon-connect.service
    echo "Enabled and started cinnamon-connect.service"
fi

# 6. Configure firewall rules (firewalld on Fedora, ufw on Ubuntu/Debian)
if [[ "${CONFIGURE_FIREWALL}" -eq 1 ]]; then
    if command -v firewall-cmd >/dev/null 2>&1 || command -v ufw >/dev/null 2>&1; then
        echo ""
        echo "Configuring firewall rules (TCP/UDP 1716-1764)..."
        if ! "${ROOT_DIR}/scripts/setup-firewall.sh" apply; then
            echo "Skipped automatic firewall setup. You can run it later with:"
            echo "  sudo ${ROOT_DIR}/scripts/setup-firewall.sh apply"
        fi
    fi
fi

echo ""
echo "Done! Add 'Cinnamon Connect' from Cinnamon Applets settings."
echo "View logs anytime with: journalctl --user -u cinnamon-connect -f"
