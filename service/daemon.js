#!/usr/bin/env cjs
'use strict';

imports.gi.versions.Gtk = '3.0';
const { Gio, GLib, Gtk } = imports.gi;

// Add the service/ directory to the module search path
const scriptPath = GLib.path_get_dirname(imports.system.programInvocationName);
imports.searchPath.unshift(scriptPath);

const DBus = imports.dbus;
const { Config } = imports.core.config;
const { LanBackend } = imports.backends.lan;
const { SettingsWindow } = imports.ui.settings;

class CinnamonConnectDaemon {
    constructor() {
        this._app = new Gtk.Application({
            application_id: DBus.BUS_NAME,
            flags: Gio.ApplicationFlags.IS_SERVICE,
        });

        this._config = null;
        this._objectManager = null;
        this._serviceImpl = null;
        this._settingsWindow = null;
        this._devices = [];
        this._backend = null;

        this._app.connect('startup', () => this._onStartup());
        this._app.connect('activate', () => {});
        this._app.connect('shutdown', () => this._onShutdown());
    }

    _onStartup() {
        // Keep the background daemon alive even with no open windows
        this._app.hold();

        this._config = new Config();

        const connection = this._app.get_dbus_connection();
        this._objectManager = new Gio.DBusObjectManagerServer({
            object_path: DBus.OBJECT_PATH,
        });
        this._objectManager.set_connection(connection);

        this._settingsWindow = new SettingsWindow(
            this._config,
            () => {
                for (const dev of this._devices) {
                    dev.refreshCommands();
                }
            },
            (deviceId, pluginId) => {
                for (const dev of this._devices) {
                    if (!deviceId || dev.Id === deviceId) {
                        dev.onPluginChanged(pluginId);
                    }
                }
            }
        );

        this._serviceImpl = Gio.DBusExportedObject.wrapJSObject(DBus.SERVICE_IFACE_XML, {
            OpenSettings: () => this._settingsWindow.open(),
            OpenDeviceSettings: (deviceId) => this._settingsWindow.open(deviceId),
        });
        this._serviceImpl.export(connection, DBus.OBJECT_PATH);

        log(`Cinnamon Connect daemon started on ${DBus.BUS_NAME} (${this._config.deviceName})`);

        this._backend = new LanBackend(this._config, (device) => {
            this._devices.push(device);
            this._objectManager.export(device.dbusObject);
            log(`Exported device: ${device.Name} at ${device.objectPath}`);
        });
        this._backend.start();
    }

    _onShutdown() {
        if (this._backend) {
            this._backend.stop();
        }
        log('Cinnamon Connect daemon stopped.');
    }

    run(argv) {
        return this._app.run(argv);
    }
}

const daemon = new CinnamonConnectDaemon();
daemon.run([imports.system.programInvocationName, ...ARGV]);
