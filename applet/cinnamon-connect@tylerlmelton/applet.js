'use strict';

const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;
const Main = imports.ui.main;
const St = imports.gi.St;
const { Gio, GLib } = imports.gi;

const BUS_NAME = 'org.cinnamon.Connect';
const OBJECT_PATH = '/org/cinnamon/Connect';
const DEVICE_IFACE = 'org.cinnamon.Connect.Device';

class CinnamonConnectApplet extends Applet.IconApplet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);

        this.set_applet_icon_symbolic_name('phone-symbolic');
        this.set_applet_tooltip('Cinnamon Connect');

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this.menu.box.set_style('min-width: 260px;');
        this.menuManager.addMenu(this.menu);

        this._subIds = [];
        this._lastStateKey = null;
        this._pendingObjects = null;

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen && this._pendingObjects !== null) {
                const pending = this._pendingObjects;
                this._pendingObjects = null;
                this._rebuildMenu(pending, true);
            }
        });

        this._renderEmptyState('Connecting to Cinnamon Connect daemon...');
        this._subscribeSignals();
        this._refreshDevices();
    }

    on_applet_clicked() {
        this.menu.toggle();
        if (!this.menu.isOpen) {
            this._refreshDevices();
        }
    }

    _subscribeSignals() {
        // Refresh whenever devices are added/removed or properties change
        this._subIds.push(
            Gio.DBus.session.signal_subscribe(
                BUS_NAME,
                'org.freedesktop.DBus.Properties',
                'PropertiesChanged',
                null,
                DEVICE_IFACE,
                Gio.DBusSignalFlags.NONE,
                () => this._refreshDevices()
            ),
            Gio.DBus.session.signal_subscribe(
                BUS_NAME,
                'org.freedesktop.DBus.ObjectManager',
                'InterfacesAdded',
                OBJECT_PATH,
                null,
                Gio.DBusSignalFlags.NONE,
                () => this._refreshDevices()
            ),
            Gio.DBus.session.signal_subscribe(
                BUS_NAME,
                'org.freedesktop.DBus.ObjectManager',
                'InterfacesRemoved',
                OBJECT_PATH,
                null,
                Gio.DBusSignalFlags.NONE,
                () => this._refreshDevices()
            ),
            Gio.DBus.session.signal_subscribe(
                'org.freedesktop.DBus',
                'org.freedesktop.DBus',
                'NameOwnerChanged',
                '/org/freedesktop/DBus',
                BUS_NAME,
                Gio.DBusSignalFlags.NONE,
                () => this._refreshDevices()
            )
        );
    }

    _callDeviceMethod(objectPath, method, params = null) {
        Gio.DBus.session.call(
            BUS_NAME,
            objectPath,
            DEVICE_IFACE,
            method,
            params,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            null
        );
    }

    _refreshDevices() {
        Gio.DBus.session.call(
            BUS_NAME,
            OBJECT_PATH,
            'org.freedesktop.DBus.ObjectManager',
            'GetManagedObjects',
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                try {
                    const reply = conn.call_finish(res);
                    const [objects] = reply.deep_unpack();
                    this._rebuildMenu(objects);
                } catch (_e) {
                    this._renderEmptyState('Daemon not running');
                    this._appendSettingsItem();
                    this.set_applet_tooltip('Cinnamon Connect (Disconnected)');
                }
            }
        );
    }

    _renderEmptyState(text) {
        this.menu.removeAll();
        const item = new PopupMenu.PopupMenuItem(text, { reactive: false });
        this.menu.addMenuItem(item);
    }

    _addIconAction(menu, label, iconName, callback) {
        const item = new PopupMenu.PopupIconMenuItem(label, iconName, St.IconType.SYMBOLIC);
        item.connect('activate', callback);
        menu.addMenuItem(item);
    }

    _openDeviceSettings(deviceId) {
        Gio.DBus.session.call(
            BUS_NAME,
            OBJECT_PATH,
            'org.cinnamon.Connect.Service',
            'OpenDeviceSettings',
            new GLib.Variant('(s)', [deviceId]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            null
        );
    }

    _appendSettingsItem() {
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addIconAction(this.menu, 'Settings…', 'preferences-system-symbolic', () => {
            Gio.DBus.session.call(
                BUS_NAME,
                OBJECT_PATH,
                'org.cinnamon.Connect.Service',
                'OpenSettings',
                null,
                null,
                Gio.DBusCallFlags.NONE,
                -1,
                null,
                null
            );
        });
    }

    _unpack(props, key, fallback) {
        return props[key] !== undefined ? props[key].deep_unpack() : fallback;
    }

    _rebuildMenu(objects, force = false) {
        const devices = [];
        for (const [objPath, ifaces] of Object.entries(objects || {})) {
            if (ifaces[DEVICE_IFACE]) {
                const props = ifaces[DEVICE_IFACE];
                devices.push({
                    objPath,
                    id: this._unpack(props, 'Id', ''),
                    name: this._unpack(props, 'Name', 'Unknown Device'),
                    connected: this._unpack(props, 'Connected', false),
                    paired: this._unpack(props, 'Paired', false),
                    charge: this._unpack(props, 'BatteryCharge', -1),
                    charging: this._unpack(props, 'BatteryCharging', false),
                });
            }
        }

        const stateKey = JSON.stringify(devices);
        if (!force && stateKey === this._lastStateKey) {
            return;
        }

        // Never destroy/rebuild menu items while the user has the popup open
        if (!force && this.menu.isOpen) {
            this._pendingObjects = objects;
            return;
        }

        this._lastStateKey = stateKey;
        this.menu.removeAll();

        if (devices.length === 0) {
            this._renderEmptyState('No devices found');
            this._appendSettingsItem();
            this.set_applet_tooltip('Cinnamon Connect (No devices)');
            return;
        }

        this.set_applet_tooltip(`Cinnamon Connect (${devices.length} device${devices.length === 1 ? '' : 's'})`);

        for (const { objPath, id, name, connected, paired, charge, charging } of devices) {

            let label = name;
            if (connected && charge >= 0) {
                label += ` (${charge}%${charging ? ' ⚡' : ''})`;
            } else if (!connected) {
                label += ' (Offline)';
            }

            const subMenu = new PopupMenu.PopupSubMenuMenuItem(label);

            if (connected && paired) {
                this._addIconAction(subMenu.menu, 'Send Ping', 'dialog-information-symbolic', () => {
                    this._callDeviceMethod(objPath, 'Ping', new GLib.Variant('(s)', ['Hello from Cinnamon!']));
                });

                this._addIconAction(subMenu.menu, 'Send File…', 'document-send-symbolic', () => {
                    try {
                        const proc = Gio.Subprocess.new(
                            ['zenity', '--file-selection', '--title', `Send file to ${name}`],
                            Gio.SubprocessFlags.STDOUT_PIPE
                        );
                        proc.communicate_utf8_async(null, null, (p, res) => {
                            try {
                                const [, stdout] = p.communicate_utf8_finish(res);
                                const selected = stdout ? stdout.trim() : '';
                                if (p.get_successful() && selected) {
                                    this._callDeviceMethod(objPath, 'SendFile', new GLib.Variant('(s)', [selected]));
                                }
                            } catch (e) {
                                global.logError(`[cinnamon-connect] File picker error: ${e.message}`);
                            }
                        });
                    } catch (_e) {
                        Main.notify('Cinnamon Connect', 'Install zenity or use Nemo right-click to send files.');
                    }
                });

                this._addIconAction(subMenu.menu, 'Browse Files', 'folder-remote-symbolic', () => {
                    this._callDeviceMethod(objPath, 'BrowseFiles');
                });

                this._addIconAction(subMenu.menu, 'SMS / Messages', 'mail-unread-symbolic', () => {
                    this._callDeviceMethod(objPath, 'OpenSmsWindow');
                });

                this._addIconAction(subMenu.menu, 'Ring Phone', 'audio-volume-high-symbolic', () => {
                    this._callDeviceMethod(objPath, 'Ring');
                });

                subMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                if (id) {
                    this._addIconAction(subMenu.menu, 'Plugin Settings…', 'preferences-system-symbolic', () => {
                        this._openDeviceSettings(id);
                    });
                }
                this._addIconAction(subMenu.menu, 'Unpair', 'edit-delete-symbolic', () => {
                    this._callDeviceMethod(objPath, 'Unpair');
                });
            } else if (connected && !paired) {
                this._addIconAction(subMenu.menu, 'Pair Device', 'network-wireless-symbolic', () => {
                    this._callDeviceMethod(objPath, 'Pair');
                });
            } else {
                subMenu.menu.addMenuItem(new PopupMenu.PopupMenuItem('Device is offline', { reactive: false }));
                if (paired && id) {
                    subMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                    this._addIconAction(subMenu.menu, 'Plugin Settings…', 'preferences-system-symbolic', () => {
                        this._openDeviceSettings(id);
                    });
                }
            }

            this.menu.addMenuItem(subMenu);
        }

        this._appendSettingsItem();
    }

    on_applet_removed_from_panel() {
        for (const id of this._subIds) {
            Gio.DBus.session.signal_unsubscribe(id);
        }
        this._subIds = [];
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new CinnamonConnectApplet(metadata, orientation, panelHeight, instanceId);
}
