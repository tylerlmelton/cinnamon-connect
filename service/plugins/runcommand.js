'use strict';

const { Gio } = imports.gi;
const Packet = imports.core.packet;
const Notify = imports.core.notify;

var RunCommandPlugin = class RunCommandPlugin {
    constructor(device, config) {
        this._device = device;
        this._config = config;
    }

    onConnected() {
        if (!this._device.Paired) {
            return;
        }
        this.sendCommandList();
    }

    sendCommandList() {
        if (!this._device.Connected || !this._device.Paired || !this._config) {
            return;
        }
        const commands = this._config.getCommands();
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.runcommand', {
                commandList: JSON.stringify(commands),
                canAddCommand: false,
            })
        );
    }

    handlePacket(packet) {
        const body = packet.body || {};

        if (body.requestCommandList) {
            this.sendCommandList();
            return;
        }

        if (typeof body.key === 'string' && this._config) {
            const commands = this._config.getCommands();
            const entry = commands[body.key];
            if (!entry || !entry.command) {
                log(`[${this._device.Name}] Unknown RunCommand key: ${body.key}`);
                return;
            }

            log(`[${this._device.Name}] Running command "${entry.name}": ${entry.command}`);
            try {
                Gio.Subprocess.new(['sh', '-c', entry.command], Gio.SubprocessFlags.NONE);
                Notify.sendNotification('Cinnamon Connect', `Ran "${entry.name}" from ${this._device.Name}`);
            } catch (e) {
                logError(e, `[${this._device.Name}] Failed to run command "${entry.name}"`);
            }
        }
    }
};
