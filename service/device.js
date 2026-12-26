'use strict';

imports.gi.versions.Gtk = '3.0';
const { Gio, GLib, Gtk } = imports.gi;
const ByteArray = imports.byteArray;
const DBus = imports.dbus;
const Packet = imports.core.packet;
const Notify = imports.core.notify;
const { SharePlugin } = imports.plugins.share;
const { ClipboardPlugin } = imports.plugins.clipboard;
const { NotificationPlugin } = imports.plugins.notification;
const { MprisPlugin } = imports.plugins.mpris;
const { MousepadPlugin } = imports.plugins.mousepad;
const { SftpPlugin } = imports.plugins.sftp;
const { SmsPlugin } = imports.plugins.sms;
const { RunCommandPlugin } = imports.plugins.runcommand;

var Device = class Device {
    constructor(props, config) {
        this._config = config;
        this._id = props.id;
        this._name = props.name || 'Unknown Device';
        this._type = props.type || 'phone';
        this._connected = Boolean(props.connected);
        this._paired = config ? config.isTrusted(this._id) : Boolean(props.paired);
        this._batteryCharge = props.batteryCharge !== undefined ? props.batteryCharge : -1;
        this._batteryCharging = Boolean(props.batteryCharging);

        this._channel = null;
        this._peerHost = null;
        this._inputStream = null;
        this._cancellable = null;
        this._pairRequested = false;

        this._sharePlugin = new SharePlugin(this, config);
        this._clipboardPlugin = new ClipboardPlugin(this);
        this._notificationPlugin = new NotificationPlugin(this);
        this._mprisPlugin = new MprisPlugin(this);
        this._mousepadPlugin = new MousepadPlugin(this);
        this._sftpPlugin = new SftpPlugin(this);
        this._smsPlugin = new SmsPlugin(this);
        this._runCommandPlugin = new RunCommandPlugin(this, config);

        this._objectPath = DBus.deviceObjectPath(this._id);
        this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(DBus.DEVICE_IFACE_XML, this);
        this._dbusObject = new Gio.DBusObjectSkeleton({ g_object_path: this._objectPath });
        this._dbusObject.add_interface(this._dbusImpl);
    }

    get objectPath() {
        return this._objectPath;
    }

    get dbusObject() {
        return this._dbusObject;
    }

    get peerHost() {
        return this._peerHost;
    }

    // D-Bus Properties
    get Id() {
        return this._id;
    }

    get Name() {
        return this._name;
    }

    get Type() {
        return this._type;
    }

    get Connected() {
        return this._connected;
    }

    get Paired() {
        return this._paired;
    }

    get BatteryCharge() {
        return this._batteryCharge;
    }

    get BatteryCharging() {
        return this._batteryCharging;
    }

    _emitPropChanged(name, variant) {
        this._dbusImpl.emit_property_changed(name, variant);
        try {
            Gio.DBus.session.emit_signal(
                null,
                this._objectPath,
                'org.freedesktop.DBus.Properties',
                'PropertiesChanged',
                new GLib.Variant('(sa{sv}as)', [
                    DBus.DEVICE_IFACE_NAME,
                    { [name]: variant },
                    [],
                ])
            );
        } catch (_e) {
            // Ignore if session bus is unavailable
        }
    }

    updateIdentity(body) {
        if (body.deviceName && body.deviceName !== this._name) {
            this._name = body.deviceName;
            this._emitPropChanged('Name', new GLib.Variant('s', this._name));
        }
        if (body.deviceType && body.deviceType !== this._type) {
            this._type = body.deviceType;
            this._emitPropChanged('Type', new GLib.Variant('s', this._type));
        }
    }

    setBattery(charge, charging) {
        this._batteryCharge = charge;
        this._batteryCharging = Boolean(charging);
        this._emitPropChanged('BatteryCharge', new GLib.Variant('i', this._batteryCharge));
        this._emitPropChanged('BatteryCharging', new GLib.Variant('b', this._batteryCharging));
    }

    setConnected(connected) {
        if (this._connected === Boolean(connected)) {
            return;
        }
        this._connected = Boolean(connected);
        this._emitPropChanged('Connected', new GLib.Variant('b', this._connected));
    }

    setPaired(paired) {
        if (this._paired === Boolean(paired)) {
            return;
        }
        this._paired = Boolean(paired);
        this._emitPropChanged('Paired', new GLib.Variant('b', this._paired));
    }

    attachChannel(tlsConnection) {
        this.detachChannel();

        this._channel = tlsConnection;
        try {
            const remoteAddr = tlsConnection.base_io_stream.get_remote_address();
            this._peerHost = remoteAddr ? remoteAddr.get_address().to_string() : null;
        } catch (_e) {
            this._peerHost = null;
        }
        this._cancellable = new Gio.Cancellable();
        this._inputStream = new Gio.DataInputStream({
            base_stream: tlsConnection.get_input_stream(),
        });

        this.setConnected(true);
        log(`[${this._name}] TLS channel connected (paired=${this._paired})`);

        if (this._paired) {
            this.sendPacket(Packet.createPacket('kdeconnect.battery.request', { request: true }));
            if (this._isEnabled('clipboard')) this._clipboardPlugin.onConnected();
            if (this._isEnabled('notification')) this._notificationPlugin.onConnected();
            if (this._isEnabled('mpris')) this._mprisPlugin.onConnected();
            if (this._isEnabled('mousepad')) this._mousepadPlugin.onConnected();
            if (this._isEnabled('runcommand')) this._runCommandPlugin.onConnected();
        }

        this._readNextPacket();
    }

    detachChannel() {
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._channel) {
            try {
                this._channel.close(null);
            } catch (_e) {
                // Ignore close errors
            }
            this._channel = null;
        }
        this._inputStream = null;
        this._pairRequested = false;
        this.setConnected(false);
    }

    destroy() {
        this.detachChannel();
        if (this._clipboardPlugin) this._clipboardPlugin.destroy();
        if (this._notificationPlugin) this._notificationPlugin.destroy();
        if (this._mprisPlugin) this._mprisPlugin.destroy();
        if (this._mousepadPlugin) this._mousepadPlugin.destroy();
    }

    sendPacket(packet) {
        if (!this._channel) {
            log(`[${this._name}] Cannot send ${packet.type}: not connected`);
            return;
        }
        try {
            const payload = Packet.serializePacket(packet);
            const out = this._channel.get_output_stream();
            out.write_all(ByteArray.fromString(payload), null);
        } catch (e) {
            logError(e, `[${this._name}] Failed to send packet ${packet.type}`);
            this.detachChannel();
        }
    }

    _readNextPacket() {
        const currentStream = this._inputStream;
        const currentCancellable = this._cancellable;
        if (!currentStream || !currentCancellable) {
            return;
        }

        currentStream.read_line_async(
            GLib.PRIORITY_DEFAULT,
            currentCancellable,
            (stream, res) => {
                // Ignore callbacks from a replaced/closed channel
                if (stream !== this._inputStream) {
                    return;
                }
                try {
                    const [lineBytes] = stream.read_line_finish(res);
                    if (lineBytes === null) {
                        log(`[${this._name}] Connection closed by peer`);
                        this.detachChannel();
                        return;
                    }

                    const line = ByteArray.toString(lineBytes);
                    const packet = Packet.parsePacket(line);
                    if (packet) {
                        this._handlePacket(packet);
                    }

                    this._readNextPacket();
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                        log(`[${this._name}] Channel read ended: ${e.message}`);
                        this.detachChannel();
                    }
                }
            }
        );
    }

    refreshCommands() {
        if (this._runCommandPlugin && this._isEnabled('runcommand')) {
            this._runCommandPlugin.sendCommandList();
        }
    }

    onPluginChanged(pluginId) {
        if (!this._connected || !this._paired) {
            return;
        }
        if (!this._isEnabled(pluginId)) {
            return;
        }
        switch (pluginId) {
            case 'notification':
                this._notificationPlugin.onConnected();
                break;
            case 'mpris':
                this._mprisPlugin.onConnected();
                break;
            case 'mousepad':
                this._mousepadPlugin.onConnected();
                break;
            case 'runcommand':
                this._runCommandPlugin.onConnected();
                break;
            default:
                break;
        }
    }

    isPluginEnabled(pluginId) {
        return this._isEnabled(pluginId);
    }

    _isEnabled(pluginId) {
        return !this._config || this._config.isPluginEnabled(pluginId, this._id);
    }

    _handlePacket(packet) {
        switch (packet.type) {
            case 'kdeconnect.pair':
                this._handlePairPacket(packet.body);
                break;

            case 'kdeconnect.ping': {
                const msg = packet.body.message || 'Ping!';
                log(`[${this._name}] Received ping: "${msg}"`);
                this.emitPingNotification(`${this._name}: ${msg}`);
                break;
            }

            case 'kdeconnect.battery': {
                const charge = typeof packet.body.currentCharge === 'number' ? packet.body.currentCharge : -1;
                const charging = Boolean(packet.body.isCharging);
                this.setBattery(charge, charging);
                break;
            }

            case 'kdeconnect.findmyphone.request':
                log(`[${this._name}] Received Find My Phone request`);
                this.emitPingNotification(`${this._name} is ringing this computer!`);
                break;

            case 'kdeconnect.share.request':
                if (this._paired && this._isEnabled('share')) {
                    this._sharePlugin.handlePacket(packet);
                }
                break;

            case 'kdeconnect.clipboard':
            case 'kdeconnect.clipboard.connect':
                if (this._paired && this._isEnabled('clipboard')) {
                    this._clipboardPlugin.handlePacket(packet);
                }
                break;

            case 'kdeconnect.notification':
                if (this._paired && this._isEnabled('notification')) {
                    this._notificationPlugin.handlePacket(packet);
                }
                break;

            case 'kdeconnect.mpris.request':
                if (this._paired && this._isEnabled('mpris')) {
                    this._mprisPlugin.handlePacket(packet);
                }
                break;

            case 'kdeconnect.mousepad.request':
                if (this._paired && this._isEnabled('mousepad')) {
                    this._mousepadPlugin.handlePacket(packet);
                }
                break;

            case 'kdeconnect.sftp':
                if (this._paired && this._isEnabled('sftp')) {
                    this._sftpPlugin.handlePacket(packet);
                }
                break;

            case 'kdeconnect.telephony':
                if (this._paired && this._isEnabled('sms')) {
                    this._smsPlugin.handleTelephonyPacket(packet);
                }
                break;

            case 'kdeconnect.sms.messages':
                if (this._paired && this._isEnabled('sms')) {
                    this._smsPlugin.handleMessagesPacket(packet);
                }
                break;

            case 'kdeconnect.runcommand.request':
                if (this._paired && this._isEnabled('runcommand')) {
                    this._runCommandPlugin.handlePacket(packet);
                }
                break;

            default:
                // Unhandled packet types (notifications, mpris, share, etc.) will be added in Milestone 3
                break;
        }
    }

    _completePairing(certPem) {
        this._pairRequested = false;
        if (this._config && certPem) {
            this._config.trustDevice(this._id, {
                name: this._name,
                type: this._type,
                certPem,
            });
        }
        this.setPaired(true);
        log(`[${this._name}] Paired successfully!`);
        this.sendPacket(Packet.createPacket('kdeconnect.battery.request', { request: true }));
        if (this._isEnabled('clipboard')) this._clipboardPlugin.onConnected();
        if (this._isEnabled('notification')) this._notificationPlugin.onConnected();
        if (this._isEnabled('mpris')) this._mprisPlugin.onConnected();
        if (this._isEnabled('mousepad')) this._mousepadPlugin.onConnected();
        if (this._isEnabled('runcommand')) this._runCommandPlugin.onConnected();
    }

    _handlePairPacket(body) {
        if (body.pair === true) {
            const peerCert = this._channel ? this._channel.get_peer_certificate() : null;
            const certPem = peerCert ? peerCert.certificate_pem : null;

            if (this._pairRequested || this._paired) {
                this._completePairing(certPem);
                return;
            }

            // Peer initiated pairing — ask the user with a native GTK3 dialog
            const dialog = new Gtk.MessageDialog({
                message_type: Gtk.MessageType.QUESTION,
                buttons: Gtk.ButtonsType.NONE,
                text: `Pair with ${this._name}?`,
                secondary_text: `${this._name} wants to pair with Cinnamon Connect.`,
            });
            dialog.add_button('Reject', Gtk.ResponseType.REJECT);
            dialog.add_button('Accept', Gtk.ResponseType.ACCEPT);
            dialog.connect('response', (_dlg, response) => {
                dialog.destroy();
                if (response === Gtk.ResponseType.ACCEPT) {
                    this.sendPacket(Packet.createPacket('kdeconnect.pair', { pair: true }));
                    this._completePairing(certPem);
                } else {
                    this.sendPacket(Packet.createPacket('kdeconnect.pair', { pair: false }));
                    log(`[${this._name}] Pairing rejected by user`);
                }
            });
            dialog.show_all();
        } else if (body.pair === false) {
            this._pairRequested = false;
            if (this._config) {
                this._config.untrustDevice(this._id);
            }
            this.setPaired(false);
            log(`[${this._name}] Unpaired by peer`);
        }
    }

    emitPingNotification(message) {
        this._dbusImpl.emit_signal('PingReceived', new GLib.Variant('(s)', [message]));
        Notify.sendNotification('Cinnamon Connect', message);
    }

    emitFileReceived(filePath) {
        this._dbusImpl.emit_signal('FileReceived', new GLib.Variant('(s)', [filePath]));
        const fileName = GLib.path_get_basename(filePath);
        Notify.sendNotification('Cinnamon Connect', `Received "${fileName}" from ${this._name}`);
    }

    // D-Bus Methods
    Ping(message) {
        const text = message && message.length > 0 ? message : 'Ping!';
        log(`[${this._name}] Sending ping: "${text}"`);
        this.sendPacket(Packet.createPacket('kdeconnect.ping', { message: text }));
    }

    Ring() {
        log(`[${this._name}] Sending Find My Phone ring`);
        this.sendPacket(Packet.createPacket('kdeconnect.findmyphone.request', {}));
    }

    Pair() {
        log(`[${this._name}] Requesting pairing...`);
        this._pairRequested = true;
        this.sendPacket(Packet.createPacket('kdeconnect.pair', { pair: true }));
    }

    Unpair() {
        log(`[${this._name}] Unpairing...`);
        this.sendPacket(Packet.createPacket('kdeconnect.pair', { pair: false }));
        if (this._config) {
            this._config.untrustDevice(this._id);
        }
        this.setPaired(false);
    }

    SendFile(uri) {
        if (!this._paired) {
            log(`[${this._name}] Cannot send file: device not paired`);
            return;
        }
        if (!this._isEnabled('share')) {
            log(`[${this._name}] Cannot send file: File Sharing plugin is disabled for this device`);
            return;
        }
        this._sharePlugin.sendFile(uri);
    }

    SendUrl(url) {
        if (!this._paired) {
            log(`[${this._name}] Cannot send URL: device not paired`);
            return;
        }
        if (!this._isEnabled('share')) {
            log(`[${this._name}] Cannot send URL: File Sharing plugin is disabled for this device`);
            return;
        }
        this._sharePlugin.sendUrl(url);
    }

    BrowseFiles() {
        if (!this._paired) {
            log(`[${this._name}] Cannot browse files: device not paired`);
            return;
        }
        if (!this._isEnabled('sftp')) {
            log(`[${this._name}] Cannot browse files: Browse Phone Files plugin is disabled for this device`);
            return;
        }
        this._sftpPlugin.browse();
    }

    SendSms(phoneNumber, message) {
        if (!this._paired) {
            log(`[${this._name}] Cannot send SMS: device not paired`);
            return;
        }
        if (!this._isEnabled('sms')) {
            log(`[${this._name}] Cannot send SMS: SMS & Calls plugin is disabled for this device`);
            return;
        }
        this._smsPlugin.sendSms(phoneNumber, message);
    }

    OpenSmsWindow() {
        if (!this._paired) {
            log(`[${this._name}] Cannot open SMS window: device not paired`);
            return;
        }
        if (!this._isEnabled('sms')) {
            log(`[${this._name}] Cannot open SMS window: SMS & Calls plugin is disabled for this device`);
            return;
        }
        this._smsPlugin.openWindow();
    }
};
