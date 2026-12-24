'use strict';

const { Gio, GLib } = imports.gi;
const Packet = imports.core.packet;

const PAYLOAD_PORT_MIN = 1739;
const PAYLOAD_PORT_MAX = 1764;

var SharePlugin = class SharePlugin {
    constructor(device, config) {
        this._device = device;
        this._config = config;
    }

    handlePacket(packet) {
        const body = packet.body || {};

        // Shared URL
        if (body.url) {
            log(`[${this._device.Name}] Received URL: ${body.url}`);
            try {
                Gio.AppInfo.launch_default_for_uri(body.url, null);
            } catch (e) {
                logError(e, `Failed to open URL ${body.url}`);
            }
            this._device.emitPingNotification(`Opened URL from ${this._device.Name}: ${body.url}`);
            return;
        }

        // Shared plain text
        if (body.text) {
            log(`[${this._device.Name}] Received text: ${body.text}`);
            this._device.emitPingNotification(`Text from ${this._device.Name}: ${body.text}`);
            return;
        }

        // Shared file with payload transfer
        if (packet.payloadTransferInfo && packet.payloadTransferInfo.port) {
            const filename = body.filename || `file_${Date.now()}`;
            const port = packet.payloadTransferInfo.port;
            this._receiveFile(filename, port);
        }
    }

    _getUniqueDownloadPath(filename) {
        const downloadsDir =
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ||
            GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
        GLib.mkdir_with_parents(downloadsDir, 0o755);

        const safeBase = GLib.path_get_basename(filename).replace(/[\/\\]/g, '_');
        let destPath = GLib.build_filenamev([downloadsDir, safeBase]);

        let counter = 1;
        while (GLib.file_test(destPath, GLib.FileTest.EXISTS)) {
            const dotIdx = safeBase.lastIndexOf('.');
            const candidate = dotIdx > 0
                ? `${safeBase.slice(0, dotIdx)} (${counter})${safeBase.slice(dotIdx)}`
                : `${safeBase} (${counter})`;
            destPath = GLib.build_filenamev([downloadsDir, candidate]);
            counter++;
        }

        return destPath;
    }

    _receiveFile(filename, port) {
        const host = this._device.peerHost;
        if (!host) {
            log(`[${this._device.Name}] Cannot receive ${filename}: unknown peer IP`);
            return;
        }

        const destPath = this._getUniqueDownloadPath(filename);
        log(`[${this._device.Name}] Receiving "${filename}" from ${host}:${port} -> ${destPath}`);

        const client = new Gio.SocketClient();
        client.connect_to_host_async(host, port, null, (c, res) => {
            try {
                const conn = c.connect_to_host_finish(res);
                const tlsConn = Gio.TlsClientConnection.new(conn, null);
                tlsConn.set_certificate(this._config.certificate);
                tlsConn.connect('accept-certificate', (_t, peerCert) => {
                    const trusted = this._config.getTrustedDevice(this._device.Id);
                    return trusted ? trusted.certPem === peerCert.certificate_pem : true;
                });

                tlsConn.handshake_async(GLib.PRIORITY_DEFAULT, null, (tConn, hRes) => {
                    try {
                        tConn.handshake_finish(hRes);
                        const file = Gio.File.new_for_path(destPath);
                        const outStream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);

                        outStream.splice_async(
                            tConn.get_input_stream(),
                            Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
                            GLib.PRIORITY_DEFAULT,
                            null,
                            (out, sRes) => {
                                try {
                                    const bytesWritten = out.splice_finish(sRes);
                                    log(`[${this._device.Name}] Saved "${destPath}" (${bytesWritten} bytes)`);
                                    this._device.emitFileReceived(destPath);
                                } catch (err) {
                                    logError(err, `[${this._device.Name}] File receive failed`);
                                } finally {
                                    try { tConn.close(null); } catch (_e) {}
                                }
                            }
                        );
                    } catch (err) {
                        logError(err, `[${this._device.Name}] File receive TLS handshake failed`);
                        try { tConn.close(null); } catch (_e) {}
                    }
                });
            } catch (e) {
                logError(e, `[${this._device.Name}] File receive TCP connect failed`);
            }
        });
    }

    sendUrl(url) {
        log(`[${this._device.Name}] Sending URL: ${url}`);
        this._device.sendPacket(Packet.createPacket('kdeconnect.share.request', { url }));
    }

    sendFile(uriOrPath) {
        const file = uriOrPath.startsWith('file://')
            ? Gio.File.new_for_uri(uriOrPath)
            : Gio.File.new_for_path(uriOrPath);

        if (!file.query_exists(null)) {
            log(`[${this._device.Name}] SendFile failed: file not found (${uriOrPath})`);
            return;
        }

        const info = file.query_info('standard::size,standard::display-name', Gio.FileQueryInfoFlags.NONE, null);
        const fileSize = info.get_size();
        const fileName = info.get_display_name();

        const listener = new Gio.SocketListener();
        let port = 0;
        for (let p = PAYLOAD_PORT_MIN; p <= PAYLOAD_PORT_MAX; p++) {
            try {
                listener.add_inet_port(p, null);
                port = p;
                break;
            } catch (_e) {
                // Try next port
            }
        }

        if (!port) {
            log(`[${this._device.Name}] SendFile failed: no free payload port (${PAYLOAD_PORT_MIN}-${PAYLOAD_PORT_MAX})`);
            return;
        }

        log(`[${this._device.Name}] Offering "${fileName}" (${fileSize} bytes) on port ${port}`);

        // Accept the phone's incoming payload connection
        listener.accept_async(null, (l, res) => {
            try {
                const [conn] = l.accept_finish(res);
                listener.close();

                const tlsConn = Gio.TlsServerConnection.new(conn, this._config.certificate);
                tlsConn.authentication_mode = Gio.TlsAuthenticationMode.REQUESTED;
                tlsConn.connect('accept-certificate', (_t, peerCert) => {
                    const trusted = this._config.getTrustedDevice(this._device.Id);
                    return trusted ? trusted.certPem === peerCert.certificate_pem : true;
                });

                tlsConn.handshake_async(GLib.PRIORITY_DEFAULT, null, (tConn, hRes) => {
                    try {
                        tConn.handshake_finish(hRes);
                        const inStream = file.read(null);
                        tConn.get_output_stream().splice_async(
                            inStream,
                            Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
                            GLib.PRIORITY_DEFAULT,
                            null,
                            (out, sRes) => {
                                try {
                                    const bytesSent = out.splice_finish(sRes);
                                    log(`[${this._device.Name}] Sent "${fileName}" (${bytesSent} bytes)`);
                                } catch (err) {
                                    logError(err, `[${this._device.Name}] File send stream failed`);
                                } finally {
                                    try { tConn.close(null); } catch (_e) {}
                                }
                            }
                        );
                    } catch (err) {
                        logError(err, `[${this._device.Name}] File send TLS handshake failed`);
                        try { tConn.close(null); } catch (_e) {}
                    }
                });
            } catch (e) {
                logError(e, `[${this._device.Name}] File send accept failed`);
                try { listener.close(); } catch (_e) {}
            }
        });

        // Send the share request packet with payload metadata
        const packet = Packet.createPacket('kdeconnect.share.request', {
            filename: fileName,
        });
        packet.payloadSize = fileSize;
        packet.payloadTransferInfo = { port };
        this._device.sendPacket(packet);
    }
};
