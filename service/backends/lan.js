'use strict';

const { Gio, GLib } = imports.gi;
const ByteArray = imports.byteArray;
const { Device } = imports.device;
const Packet = imports.core.packet;

const UDP_PORT = 1716;
const TCP_PORT_MIN = 1716;
const TCP_PORT_MAX = 1764;
const BROADCAST_INTERVAL_SEC = 10;

var LanBackend = class LanBackend {
    constructor(config, onDeviceAdded) {
        this._config = config;
        this._onDeviceAdded = onDeviceAdded;
        this._devices = new Map();

        this._tcpListener = null;
        this._tcpPort = TCP_PORT_MIN;
        this._udpSocket = null;
        this._udpSource = null;
        this._broadcastTimerId = 0;
        this._cancellable = new Gio.Cancellable();
    }

    start() {
        // Pre-populate previously paired devices (initially offline)
        const trusted = this._config.getTrustedDevices();
        for (const [id, info] of Object.entries(trusted)) {
            this._getOrCreateDevice({
                deviceId: id,
                deviceName: info.name,
                deviceType: info.type,
            });
        }

        this._startTcpListener();
        this._startUdpDiscovery();
    }

    stop() {
        this._cancellable.cancel();

        if (this._broadcastTimerId) {
            GLib.source_remove(this._broadcastTimerId);
            this._broadcastTimerId = 0;
        }
        if (this._udpSource) {
            this._udpSource.destroy();
            this._udpSource = null;
        }
        if (this._udpSocket) {
            this._udpSocket.close();
            this._udpSocket = null;
        }
        if (this._tcpListener) {
            this._tcpListener.close();
            this._tcpListener = null;
        }
        for (const device of this._devices.values()) {
            device.destroy();
        }
    }

    _getOrCreateDevice(identityBody) {
        const id = identityBody.deviceId;
        let device = this._devices.get(id);
        if (!device) {
            device = new Device({
                id,
                name: identityBody.deviceName,
                type: identityBody.deviceType,
                connected: false,
            }, this._config);
            this._devices.set(id, device);
            this._onDeviceAdded(device);
        } else {
            device.updateIdentity(identityBody);
        }
        return device;
    }

    _startTcpListener() {
        this._tcpListener = new Gio.SocketListener();
        let bound = false;

        for (let port = TCP_PORT_MIN; port <= TCP_PORT_MAX; port++) {
            try {
                this._tcpListener.add_inet_port(port, null);
                this._tcpPort = port;
                bound = true;
                break;
            } catch (_e) {
                // Port in use, try next
            }
        }

        if (!bound) {
            throw new Error(`Could not bind any TCP port in range ${TCP_PORT_MIN}-${TCP_PORT_MAX}`);
        }

        log(`LAN TCP listener active on port ${this._tcpPort}`);
        this._acceptNextTcp();
    }

    _acceptNextTcp() {
        this._tcpListener.accept_async(this._cancellable, (listener, res) => {
            try {
                const [connection] = listener.accept_finish(res);
                this._acceptNextTcp();
                this._handleIncomingTcp(connection);
            } catch (e) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                    logError(e, 'TCP accept error');
                }
            }
        });
    }

    _handleIncomingTcp(connection) {
        try {
            const remoteAddr = connection.get_remote_address();
            if (remoteAddr && remoteAddr.get_address().get_is_loopback()) {
                connection.close(null);
                return;
            }
        } catch (_e) {
            // Ignore address inspection errors
        }

        // Use buffer_size: 1 so DataInputStream never over-reads into the TLS handshake
        const input = new Gio.DataInputStream({
            base_stream: connection.get_input_stream(),
            buffer_size: 1,
        });
        input.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (stream, res) => {
            try {
                const [lineBytes] = stream.read_line_finish(res);
                if (!lineBytes) {
                    connection.close(null);
                    return;
                }

                const packet = Packet.parsePacket(ByteArray.toString(lineBytes));
                if (!packet || packet.type !== 'kdeconnect.identity' || !packet.body.deviceId) {
                    connection.close(null);
                    return;
                }
                if (packet.body.deviceId === this._config.deviceId ||
                    (packet.body.deviceName === GLib.get_host_name() && !this._config.isTrusted(packet.body.deviceId))) {
                    connection.close(null);
                    return;
                }

                const device = this._getOrCreateDevice(packet.body);

                // KDE Connect v7: TCP server upgrades to TLS Client
                const tlsConn = Gio.TlsClientConnection.new(connection, null);
                tlsConn.set_certificate(this._config.certificate);
                tlsConn.connect('accept-certificate', (_conn, peerCert) =>
                    this._verifyPeerCertificate(device.Id, peerCert)
                );

                tlsConn.handshake_async(GLib.PRIORITY_DEFAULT, this._cancellable, (conn, hRes) => {
                    try {
                        conn.handshake_finish(hRes);
                        device.attachChannel(conn);
                        if (device.peerHost) {
                            this._config.updateDeviceIp(device.Id, device.peerHost);
                        }
                    } catch (err) {
                        log(`[${device.Name}] Incoming TLS handshake failed: ${err.message}`);
                        try { conn.close(null); } catch (_e) {}
                    }
                });
            } catch (e) {
                log(`Incoming TCP error: ${e.message}`);
                try { connection.close(null); } catch (_e) {}
            }
        });
    }

    _startUdpDiscovery() {
        this._udpSocket = new Gio.Socket({
            family: Gio.SocketFamily.IPV4,
            type: Gio.SocketType.DATAGRAM,
            protocol: Gio.SocketProtocol.UDP,
        });
        this._udpSocket.init(null);
        this._udpSocket.set_broadcast(true);
        this._udpSocket.set_option(1 /* SOL_SOCKET */, 2 /* SO_REUSEADDR */, 1);

        const bindAddr = Gio.InetSocketAddress.new_from_string('0.0.0.0', UDP_PORT);
        try {
            this._udpSocket.bind(bindAddr, true);
            log(`LAN UDP discovery listening on port ${UDP_PORT}`);
        } catch (e) {
            log(`Warning: Could not bind UDP port ${UDP_PORT} (${e.message}). Falling back to ephemeral port (stop kdeconnectd/valent if you want full UDP discovery).`);
            const fallbackAddr = Gio.InetSocketAddress.new_from_string('0.0.0.0', 0);
            this._udpSocket.bind(fallbackAddr, true);
        }

        this._udpSource = this._udpSocket.create_source(GLib.IOCondition.IN, this._cancellable);
        this._udpSource.set_callback(() => {
            this._readUdpDatagram();
            return GLib.SOURCE_CONTINUE;
        });
        this._udpSource.attach(null);

        this.broadcastIdentity(true);
        this._broadcastTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            BROADCAST_INTERVAL_SEC,
            () => {
                this.broadcastIdentity(false);
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    broadcastIdentity(forceBroadcast = false) {
        if (!this._udpSocket) {
            return;
        }
        try {
            const trustedEntries = Object.entries(this._config.getTrustedDevices());
            const offlineTrusted = trustedEntries.filter(([id]) => {
                const dev = this._devices.get(id);
                return !dev || !dev.Connected;
            });

            // Avoid spamming UDP broadcasts when all paired devices are already connected;
            // doing so causes KDE Connect on Android to repeatedly open new TCP connections.
            if (!forceBroadcast && trustedEntries.length > 0 && offlineTrusted.length === 0) {
                return;
            }

            const packet = Packet.createIdentityPacket(this._config, this._tcpPort);
            const data = ByteArray.fromString(Packet.serializePacket(packet));

            // 1. Subnet broadcast
            const dest = Gio.InetSocketAddress.new_from_string('255.255.255.255', UDP_PORT);
            this._udpSocket.send_to(dest, data, null);

            // 2. Direct unicast to any offline paired devices (wakes Android reliably)
            for (const [, info] of offlineTrusted) {
                if (info.lastIp) {
                    try {
                        const uniDest = Gio.InetSocketAddress.new_from_string(info.lastIp, UDP_PORT);
                        this._udpSocket.send_to(uniDest, data, null);
                    } catch (_e) {
                        // Ignore unicast errors for unreachable IPs
                    }
                }
            }
        } catch (e) {
            log(`UDP broadcast failed: ${e.message}`);
        }
    }

    _readUdpDatagram() {
        try {
            const [bytes, senderAddr] = this._udpSocket.receive_bytes_from(8192, 0, null);
            if (!bytes || bytes.get_size() <= 0 || !senderAddr) {
                return;
            }

            const text = ByteArray.toString(bytes.get_data());
            const packet = Packet.parsePacket(text);
            if (!packet || packet.type !== 'kdeconnect.identity' || !packet.body.deviceId) {
                return;
            }
            if (packet.body.deviceId === this._config.deviceId ||
                (packet.body.deviceName === GLib.get_host_name() && !this._config.isTrusted(packet.body.deviceId))) {
                return;
            }

            const device = this._getOrCreateDevice(packet.body);
            if (device.Connected) {
                return;
            }

            const addr = senderAddr.get_address();
            if (addr.get_is_loopback()) {
                return;
            }

            const host = addr.to_string();
            const port = packet.body.tcpPort || TCP_PORT_MIN;
            const protoVer = packet.body.protocolVersion || 7;
            log(`[${device.Name}] Discovered via UDP (${host}:${port}, protocolVersion=${protoVer})`);
            this._connectOutgoingTcp(device, host, port, protoVer);
        } catch (e) {
            log(`UDP receive error: ${e.message}`);
        }
    }

    _connectOutgoingTcp(device, host, port, _protocolVersion = 7) {
        const client = new Gio.SocketClient();
        client.connect_to_host_async(host, port, this._cancellable, (c, res) => {
            try {
                const connection = c.connect_to_host_finish(res);
                const identity = Packet.createIdentityPacket(this._config, this._tcpPort);

                // Send identity in plaintext before TLS upgrade
                const out = connection.get_output_stream();
                out.write_all(ByteArray.fromString(Packet.serializePacket(identity)), null);

                // KDE Connect: TCP client upgrades to TLS Server
                const tlsConn = Gio.TlsServerConnection.new(connection, this._config.certificate);
                tlsConn.authentication_mode = Gio.TlsAuthenticationMode.REQUESTED;
                tlsConn.connect('accept-certificate', (_conn, peerCert) =>
                    this._verifyPeerCertificate(device.Id, peerCert)
                );

                tlsConn.handshake_async(GLib.PRIORITY_DEFAULT, this._cancellable, (conn, hRes) => {
                    try {
                        conn.handshake_finish(hRes);
                        device.attachChannel(conn);
                        if (device.peerHost) {
                            this._config.updateDeviceIp(device.Id, device.peerHost);
                        }
                    } catch (err) {
                        log(`[${device.Name}] Outgoing TLS handshake failed: ${err.message}`);
                        try { conn.close(null); } catch (_e) {}
                    }
                });
            } catch (e) {
                log(`[${device.Name}] TCP connect to ${host}:${port} failed: ${e.message}`);
            }
        });
    }

    _verifyPeerCertificate(deviceId, peerCert) {
        const trusted = this._config.getTrustedDevice(deviceId);
        if (!trusted) {
            // Unpaired device: allow self-signed cert for TOFU pairing
            return true;
        }
        return trusted.certPem === peerCert.certificate_pem;
    }
};
