#!/usr/bin/env cjs
'use strict';

const { Gio, GLib } = imports.gi;

const BUS_NAME = 'org.cinnamon.Connect';
const OBJECT_PATH = '/org/cinnamon/Connect';
const DEVICE_IFACE = 'org.cinnamon.Connect.Device';

if (ARGV.length === 0) {
    printerr('Usage: send-to-device.js <file1> [file2 ...]');
    imports.system.exit(1);
}

const manager = Gio.DBusObjectManagerClient.new_for_bus_sync(
    Gio.BusType.SESSION,
    Gio.DBusObjectManagerClientFlags.NONE,
    BUS_NAME,
    OBJECT_PATH,
    null,
    null
);

const devices = manager
    .get_objects()
    .map(obj => obj.get_interface(DEVICE_IFACE))
    .filter(proxy => {
        if (!proxy) return false;
        const connected = proxy.get_cached_property('Connected')?.deep_unpack();
        const paired = proxy.get_cached_property('Paired')?.deep_unpack();
        return Boolean(connected && paired);
    });

if (devices.length === 0) {
    printerr('No connected and paired Cinnamon Connect device found.');
    imports.system.exit(1);
}

const target = devices[0];
const deviceName = target.get_cached_property('Name')?.deep_unpack() || 'Device';

for (const filePath of ARGV) {
    print(`Sending "${filePath}" to ${deviceName}...`);
    target.call_sync(
        'SendFile',
        new GLib.Variant('(s)', [filePath]),
        Gio.DBusCallFlags.NONE,
        -1,
        null
    );
}
