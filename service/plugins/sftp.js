'use strict';

const { Gio } = imports.gi;
const Packet = imports.core.packet;
const Notify = imports.core.notify;

var SftpPlugin = class SftpPlugin {
    constructor(device) {
        this._device = device;
    }

    browse() {
        log(`[${this._device.Name}] Requesting SFTP session...`);
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.sftp.request', { startBrowsing: true })
        );
    }

    handlePacket(packet) {
        const body = packet.body || {};

        if (body.errorMessage) {
            log(`[${this._device.Name}] SFTP error from phone: ${body.errorMessage}`);
            Notify.sendNotification('Cinnamon Connect', `SFTP error: ${body.errorMessage}`);
            return;
        }

        const ip = body.ip || this._device.peerHost;
        const port = body.port;
        const user = body.user || 'kdeconnect';
        const password = body.password || '';
        const basePath = (Array.isArray(body.multiPaths) && body.multiPaths.length > 0)
            ? body.multiPaths[0]
            : (body.path || '/');

        if (!ip || !port) {
            log(`[${this._device.Name}] SFTP packet missing ip or port`);
            return;
        }

        const uri = `sftp://${encodeURIComponent(user)}@${ip}:${port}${basePath}`;
        log(`[${this._device.Name}] Mounting ${uri}`);

        const file = Gio.File.new_for_uri(uri);
        const mountOp = new Gio.MountOperation();

        mountOp.connect('ask-password', (op) => {
            op.set_username(user);
            op.set_password(password);
            op.reply(Gio.MountOperationResult.HANDLED);
        });

        mountOp.connect('ask-question', (op) => {
            // Auto-accept the paired phone's ephemeral SSH host key
            op.set_choice(0);
            op.reply(Gio.MountOperationResult.HANDLED);
        });

        file.mount_enclosing_volume(Gio.MountMountFlags.NONE, mountOp, null, (f, res) => {
            try {
                f.mount_enclosing_volume_finish(res);
                log(`[${this._device.Name}] SFTP mounted, opening in Nemo...`);
                this._openInFileManager(uri);
            } catch (e) {
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.ALREADY_MOUNTED)) {
                    this._openInFileManager(uri);
                } else {
                    logError(e, `[${this._device.Name}] SFTP mount failed`);
                    Notify.sendNotification('Cinnamon Connect', `Could not mount ${this._device.Name}: ${e.message}`);
                }
            }
        });
    }

    _openInFileManager(uri) {
        try {
            Gio.Subprocess.new(['nemo', uri], Gio.SubprocessFlags.NONE);
        } catch (_e) {
            Gio.AppInfo.launch_default_for_uri(uri, null);
        }
    }
};
