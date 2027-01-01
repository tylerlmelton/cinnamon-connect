PREFIX ?= /usr
SYSCONFDIR ?= /etc
DESTDIR ?=

DATADIR := $(PREFIX)/share
BINDIR := $(PREFIX)/bin
LIBDIR := $(PREFIX)/lib

APP_DIR := $(DATADIR)/cinnamon-connect
APPLET_UUID := cinnamon-connect@tylerlmelton
APPLET_DIR := $(DATADIR)/cinnamon/applets/$(APPLET_UUID)
NEMO_ACTION_DIR := $(DATADIR)/nemo/actions
DBUS_SERVICE_DIR := $(DATADIR)/dbus-1/services
SYSTEMD_USER_DIR := $(LIBDIR)/systemd/user
AUTOSTART_DIR := $(SYSCONFDIR)/xdg/autostart
FIREWALLD_SERVICE_DIR := $(LIBDIR)/firewalld/services
UFW_APP_DIR := $(SYSCONFDIR)/ufw/applications.d

DAEMON_PATH := $(APP_DIR)/service/daemon.js
SEND_SCRIPT := $(BINDIR)/cinnamon-connect-send
FIREWALL_SCRIPT := $(BINDIR)/cinnamon-connect-firewall

.PHONY: all install uninstall clean

all:
	@true

install:
	# 1. Service daemon & plugins
	install -d "$(DESTDIR)$(APP_DIR)/service"
	install -d "$(DESTDIR)$(APP_DIR)/service/backends"
	install -d "$(DESTDIR)$(APP_DIR)/service/core"
	install -d "$(DESTDIR)$(APP_DIR)/service/plugins"
	install -d "$(DESTDIR)$(APP_DIR)/service/ui"
	install -m 0755 service/daemon.js "$(DESTDIR)$(APP_DIR)/service/daemon.js"
	install -m 0644 service/dbus.js service/device.js "$(DESTDIR)$(APP_DIR)/service/"
	install -m 0644 service/backends/*.js "$(DESTDIR)$(APP_DIR)/service/backends/"
	install -m 0644 service/core/*.js "$(DESTDIR)$(APP_DIR)/service/core/"
	install -m 0644 service/plugins/*.js "$(DESTDIR)$(APP_DIR)/service/plugins/"
	install -m 0644 service/ui/*.js "$(DESTDIR)$(APP_DIR)/service/ui/"

	# 2. Nemo helper script
	install -d "$(DESTDIR)$(BINDIR)"
	install -m 0755 scripts/send-to-device.js "$(DESTDIR)$(SEND_SCRIPT)"

	# 3. Cinnamon Applet
	install -d "$(DESTDIR)$(APPLET_DIR)"
	install -m 0644 applet/$(APPLET_UUID)/applet.js applet/$(APPLET_UUID)/metadata.json \
		"$(DESTDIR)$(APPLET_DIR)/"

	# 4. Nemo right-click action
	install -d "$(DESTDIR)$(NEMO_ACTION_DIR)"
	sed "s|@SEND_SCRIPT@|$(SEND_SCRIPT)|g" data/cinnamon-connect-send.nemo_action.in \
		> "$(DESTDIR)$(NEMO_ACTION_DIR)/cinnamon-connect-send.nemo_action"
	chmod 0644 "$(DESTDIR)$(NEMO_ACTION_DIR)/cinnamon-connect-send.nemo_action"

	# 5. D-Bus activation service
	install -d "$(DESTDIR)$(DBUS_SERVICE_DIR)"
	sed "s|@DAEMON_PATH@|$(DAEMON_PATH)|g" data/org.cinnamon.Connect.service.in \
		> "$(DESTDIR)$(DBUS_SERVICE_DIR)/org.cinnamon.Connect.service"
	chmod 0644 "$(DESTDIR)$(DBUS_SERVICE_DIR)/org.cinnamon.Connect.service"

	# 6. systemd user service
	install -d "$(DESTDIR)$(SYSTEMD_USER_DIR)"
	sed "s|@DAEMON_PATH@|$(DAEMON_PATH)|g" data/cinnamon-connect.service.in \
		> "$(DESTDIR)$(SYSTEMD_USER_DIR)/cinnamon-connect.service"
	chmod 0644 "$(DESTDIR)$(SYSTEMD_USER_DIR)/cinnamon-connect.service"

	# 7. XDG autostart entry
	install -d "$(DESTDIR)$(AUTOSTART_DIR)"
	sed "s|@DAEMON_PATH@|$(DAEMON_PATH)|g" data/cinnamon-connect.desktop.in \
		> "$(DESTDIR)$(AUTOSTART_DIR)/cinnamon-connect.desktop"
	chmod 0644 "$(DESTDIR)$(AUTOSTART_DIR)/cinnamon-connect.desktop"

	# 8. Firewall profiles (firewalld & ufw) and helper script
	install -d "$(DESTDIR)$(FIREWALLD_SERVICE_DIR)"
	install -m 0644 data/cinnamon-connect.xml \
		"$(DESTDIR)$(FIREWALLD_SERVICE_DIR)/cinnamon-connect.xml"
	install -d "$(DESTDIR)$(UFW_APP_DIR)"
	install -m 0644 data/cinnamon-connect.ufw \
		"$(DESTDIR)$(UFW_APP_DIR)/cinnamon-connect"
	install -m 0755 scripts/setup-firewall.sh "$(DESTDIR)$(FIREWALL_SCRIPT)"

uninstall:
	rm -rf "$(DESTDIR)$(APP_DIR)"
	rm -rf "$(DESTDIR)$(APPLET_DIR)"
	rm -f "$(DESTDIR)$(SEND_SCRIPT)"
	rm -f "$(DESTDIR)$(FIREWALL_SCRIPT)"
	rm -f "$(DESTDIR)$(NEMO_ACTION_DIR)/cinnamon-connect-send.nemo_action"
	rm -f "$(DESTDIR)$(DBUS_SERVICE_DIR)/org.cinnamon.Connect.service"
	rm -f "$(DESTDIR)$(SYSTEMD_USER_DIR)/cinnamon-connect.service"
	rm -f "$(DESTDIR)$(AUTOSTART_DIR)/cinnamon-connect.desktop"
	rm -f "$(DESTDIR)$(FIREWALLD_SERVICE_DIR)/cinnamon-connect.xml"
	rm -f "$(DESTDIR)$(UFW_APP_DIR)/cinnamon-connect"

clean:
	@true
