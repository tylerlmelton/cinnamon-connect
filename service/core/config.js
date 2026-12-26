'use strict';

const { Gio, GLib } = imports.gi;
const ByteArray = imports.byteArray;

const CONFIG_DIR = GLib.build_filenamev([GLib.get_user_config_dir(), 'cinnamon-connect']);
const CONFIG_PATH = GLib.build_filenamev([CONFIG_DIR, 'config.json']);
const CERT_PATH = GLib.build_filenamev([CONFIG_DIR, 'certificate.pem']);
const KEY_PATH = GLib.build_filenamev([CONFIG_DIR, 'private.pem']);

var Config = class Config {
    constructor() {
        GLib.mkdir_with_parents(CONFIG_DIR, 0o700);
        this._data = this._loadConfig();
        this._certificate = this._loadOrCreateCertificate();
    }

    get deviceId() {
        return this._data.deviceId;
    }

    get deviceName() {
        return this._data.deviceName;
    }

    setDeviceName(name) {
        const trimmed = (name || '').trim();
        if (trimmed) {
            this._data.deviceName = trimmed;
            this._saveConfig();
        }
    }

    isPluginEnabled(pluginId, deviceId = null) {
        if (deviceId && this._data.trustedDevices && this._data.trustedDevices[deviceId]) {
            const devPlugins = this._data.trustedDevices[deviceId].enabledPlugins;
            if (devPlugins && typeof devPlugins[pluginId] === 'boolean') {
                return devPlugins[pluginId];
            }
        }
        if (!this._data.enabledPlugins) {
            return true;
        }
        return this._data.enabledPlugins[pluginId] !== false;
    }

    setPluginEnabled(pluginId, enabled) {
        if (!this._data.enabledPlugins) {
            this._data.enabledPlugins = {};
        }
        this._data.enabledPlugins[pluginId] = Boolean(enabled);
        this._saveConfig();
    }

    setDevicePluginEnabled(deviceId, pluginId, enabled) {
        if (!deviceId || !this._data.trustedDevices || !this._data.trustedDevices[deviceId]) {
            return;
        }
        if (!this._data.trustedDevices[deviceId].enabledPlugins) {
            this._data.trustedDevices[deviceId].enabledPlugins = {};
        }
        this._data.trustedDevices[deviceId].enabledPlugins[pluginId] = Boolean(enabled);
        this._saveConfig();
    }

    hasDevicePluginOverrides(deviceId) {
        if (!deviceId || !this._data.trustedDevices || !this._data.trustedDevices[deviceId]) {
            return false;
        }
        const devPlugins = this._data.trustedDevices[deviceId].enabledPlugins;
        return Boolean(devPlugins && Object.keys(devPlugins).length > 0);
    }

    resetDevicePlugins(deviceId) {
        if (!deviceId || !this._data.trustedDevices || !this._data.trustedDevices[deviceId]) {
            return;
        }
        if (this._data.trustedDevices[deviceId].enabledPlugins) {
            delete this._data.trustedDevices[deviceId].enabledPlugins;
            this._saveConfig();
        }
    }

    get certificate() {
        return this._certificate;
    }

    isTrusted(deviceId) {
        return Boolean(this._data.trustedDevices && this._data.trustedDevices[deviceId]);
    }

    getTrustedDevice(deviceId) {
        return this._data.trustedDevices ? this._data.trustedDevices[deviceId] || null : null;
    }

    getTrustedDevices() {
        return this._data.trustedDevices || {};
    }

    trustDevice(deviceId, info) {
        if (!this._data.trustedDevices) {
            this._data.trustedDevices = {};
        }
        const existing = this._data.trustedDevices[deviceId] || {};
        const entry = {
            name: info.name,
            type: info.type || 'phone',
            certPem: info.certPem,
            lastIp: info.lastIp || existing.lastIp || null,
        };
        if (existing.enabledPlugins) {
            entry.enabledPlugins = existing.enabledPlugins;
        }
        this._data.trustedDevices[deviceId] = entry;
        this._saveConfig();
    }

    updateDeviceIp(deviceId, ip) {
        if (!ip || !this._data.trustedDevices || !this._data.trustedDevices[deviceId]) {
            return;
        }
        if (this._data.trustedDevices[deviceId].lastIp !== ip) {
            this._data.trustedDevices[deviceId].lastIp = ip;
            this._saveConfig();
        }
    }

    untrustDevice(deviceId) {
        if (this._data.trustedDevices && this._data.trustedDevices[deviceId]) {
            delete this._data.trustedDevices[deviceId];
            this._saveConfig();
        }
    }

    getCommands() {
        if (!this._data.commands) {
            this._data.commands = {
                lock: {
                    name: 'Lock Screen',
                    command: 'cinnamon-screensaver-command -l',
                },
                suspend: {
                    name: 'Suspend',
                    command: 'systemctl suspend',
                },
                mute: {
                    name: 'Toggle Mute',
                    command: 'pactl set-sink-mute @DEFAULT_SINK@ toggle',
                },
                screenshot: {
                    name: 'Screenshot',
                    command: 'cinnamon-screenshot',
                },
            };
            this._saveConfig();
        } else if (this._data.commands.screenshot &&
                   this._data.commands.screenshot.command === 'gnome-screenshot -d 3') {
            this._data.commands.screenshot = {
                name: 'Screenshot',
                command: 'cinnamon-screenshot',
            };
            this._saveConfig();
        }
        return this._data.commands;
    }

    setCommands(commands) {
        this._data.commands = commands;
        this._saveConfig();
    }

    _loadConfig() {
        try {
            if (GLib.file_test(CONFIG_PATH, GLib.FileTest.EXISTS)) {
                const [, bytes] = GLib.file_get_contents(CONFIG_PATH);
                const parsed = JSON.parse(ByteArray.toString(bytes));
                if (parsed.deviceId) {
                    return parsed;
                }
            }
        } catch (e) {
            logError(e, 'Failed to read config.json, creating a new one');
        }

        const data = {
            deviceId: GLib.uuid_string_random().replace(/-/g, '_'),
            deviceName: GLib.get_host_name() || 'Cinnamon',
            trustedDevices: {},
        };
        this._data = data;
        this._saveConfig();
        return data;
    }

    _saveConfig() {
        const json = JSON.stringify(this._data, null, 2);
        GLib.file_set_contents(CONFIG_PATH, json);
    }

    _loadOrCreateCertificate() {
        if (!GLib.file_test(CERT_PATH, GLib.FileTest.EXISTS) ||
            !GLib.file_test(KEY_PATH, GLib.FileTest.EXISTS)) {
            log('Generating self-signed TLS certificate for Cinnamon Connect...');
            const proc = Gio.Subprocess.new(
                [
                    'openssl', 'req', '-x509',
                    '-newkey', 'rsa:2048',
                    '-keyout', KEY_PATH,
                    '-out', CERT_PATH,
                    '-days', '3650',
                    '-nodes',
                    '-subj', `/CN=${this._data.deviceId}/O=CinnamonConnect/OU=CinnamonConnect`,
                ],
                Gio.SubprocessFlags.STDERR_PIPE
            );
            const [, , stderr] = proc.communicate_utf8(null, null);
            if (!proc.get_successful()) {
                throw new Error(`OpenSSL certificate generation failed: ${stderr}`);
            }
            GLib.chmod(KEY_PATH, 0o600);
        }

        return Gio.TlsCertificate.new_from_files(CERT_PATH, KEY_PATH);
    }
};
