#!/usr/bin/env bash
set -euo pipefail
umask 0022

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG_NAME="cinnamon-connect"
VERSION="${1:-1.0.0}"
ARCH="all"
DIST_DIR="${ROOT_DIR}/dist"
STAGE_DIR="$(mktemp -d)"
DEB_PATH="${DIST_DIR}/${PKG_NAME}_${VERSION}_${ARCH}.deb"

trap 'rm -rf "${STAGE_DIR}"' EXIT
chmod 0755 "${STAGE_DIR}"

mkdir -p "${DIST_DIR}"
mkdir -p "${STAGE_DIR}/DEBIAN"
mkdir -p "${STAGE_DIR}/usr/share/cinnamon-connect"
mkdir -p "${STAGE_DIR}/usr/bin"
mkdir -p "${STAGE_DIR}/usr/share/cinnamon/applets/cinnamon-connect@tylerlmelton"
mkdir -p "${STAGE_DIR}/usr/share/nemo/actions"
mkdir -p "${STAGE_DIR}/usr/share/dbus-1/services"
mkdir -p "${STAGE_DIR}/usr/lib/systemd/user"
mkdir -p "${STAGE_DIR}/etc/xdg/autostart"

# 1. Service daemon & plugins
cp -r "${ROOT_DIR}/service" "${STAGE_DIR}/usr/share/cinnamon-connect/"
chmod 0755 "${STAGE_DIR}/usr/share/cinnamon-connect/service/daemon.js"

# 2. Nemo helper script
cp "${ROOT_DIR}/scripts/send-to-device.js" "${STAGE_DIR}/usr/bin/cinnamon-connect-send"
chmod 0755 "${STAGE_DIR}/usr/bin/cinnamon-connect-send"

# 3. Cinnamon Applet
cp -r "${ROOT_DIR}/applet/cinnamon-connect@tylerlmelton/." \
    "${STAGE_DIR}/usr/share/cinnamon/applets/cinnamon-connect@tylerlmelton/"

# 4. Nemo right-click action
sed "s|@SEND_SCRIPT@|/usr/bin/cinnamon-connect-send|g" \
    "${ROOT_DIR}/data/cinnamon-connect-send.nemo_action.in" \
    > "${STAGE_DIR}/usr/share/nemo/actions/cinnamon-connect-send.nemo_action"

# 5. D-Bus activation service
sed "s|@DAEMON_PATH@|/usr/share/cinnamon-connect/service/daemon.js|g" \
    "${ROOT_DIR}/data/org.cinnamon.Connect.service.in" \
    > "${STAGE_DIR}/usr/share/dbus-1/services/org.cinnamon.Connect.service"

# 6. systemd user service
sed "s|@DAEMON_PATH@|/usr/share/cinnamon-connect/service/daemon.js|g" \
    "${ROOT_DIR}/data/cinnamon-connect.service.in" \
    > "${STAGE_DIR}/usr/lib/systemd/user/cinnamon-connect.service"

# 7. XDG autostart entry
sed "s|@DAEMON_PATH@|/usr/share/cinnamon-connect/service/daemon.js|g" \
    "${ROOT_DIR}/data/cinnamon-connect.desktop.in" \
    > "${STAGE_DIR}/etc/xdg/autostart/cinnamon-connect.desktop"

# 8. Debian control file
cat > "${STAGE_DIR}/DEBIAN/control" <<EOF
Package: ${PKG_NAME}
Version: ${VERSION}
Section: net
Priority: optional
Architecture: ${ARCH}
Maintainer: Tyler Melton <tylerlmelton@users.noreply.github.com>
Depends: cjs, cinnamon, openssl, xdotool, gir1.2-gtk-3.0, nemo
Recommends: zenity
Description: Native KDE Connect implementation for the Cinnamon desktop
 A GSConnect-style KDE Connect daemon, Cinnamon panel applet, and Nemo
 integration built with CJS, GLib/GIO, GTK3, and D-Bus.
EOF

chmod 0755 "${STAGE_DIR}/DEBIAN"
chmod 0644 "${STAGE_DIR}/DEBIAN/control"

dpkg-deb --build --root-owner-group "${STAGE_DIR}" "${DEB_PATH}"
echo "Built: ${DEB_PATH}"
