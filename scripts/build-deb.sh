#!/usr/bin/env bash
set -euo pipefail
umask 0022

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG_NAME="cinnamon-connect"
VERSION="${1:-1.3.0}"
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
mkdir -p "${STAGE_DIR}/usr/lib/firewalld/services"
mkdir -p "${STAGE_DIR}/etc/ufw/applications.d"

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

# 8. Firewall profiles (firewalld & ufw) and helper script
cp "${ROOT_DIR}/data/cinnamon-connect.xml" \
    "${STAGE_DIR}/usr/lib/firewalld/services/cinnamon-connect.xml"
chmod 0644 "${STAGE_DIR}/usr/lib/firewalld/services/cinnamon-connect.xml"
cp "${ROOT_DIR}/data/cinnamon-connect.ufw" \
    "${STAGE_DIR}/etc/ufw/applications.d/cinnamon-connect"
chmod 0644 "${STAGE_DIR}/etc/ufw/applications.d/cinnamon-connect"
cp "${ROOT_DIR}/scripts/setup-firewall.sh" "${STAGE_DIR}/usr/bin/cinnamon-connect-firewall"
chmod 0755 "${STAGE_DIR}/usr/bin/cinnamon-connect-firewall"

# 9. Debian control & maintainer scripts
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

sed '/^#DEBHELPER#/d' "${ROOT_DIR}/debian/postinst" > "${STAGE_DIR}/DEBIAN/postinst"
sed '/^#DEBHELPER#/d' "${ROOT_DIR}/debian/prerm" > "${STAGE_DIR}/DEBIAN/prerm"

chmod 0755 "${STAGE_DIR}/DEBIAN" "${STAGE_DIR}/DEBIAN/postinst" "${STAGE_DIR}/DEBIAN/prerm"
chmod 0644 "${STAGE_DIR}/DEBIAN/control"

dpkg-deb --build --root-owner-group "${STAGE_DIR}" "${DEB_PATH}"
echo "Built: ${DEB_PATH}"
