'use strict';

imports.gi.versions.Gtk = '3.0';
const { Gtk, Gdk } = imports.gi;
const Packet = imports.core.packet;

var ClipboardPlugin = class ClipboardPlugin {
    constructor(device) {
        this._device = device;
        this._clipboard = null;
        this._ownerChangeId = 0;
        this._lastContent = null;
        this._lastTimestamp = 0;
        this._lastSyncedContent = null;

        this._initClipboard();
    }

    _initClipboard() {
        try {
            const display = Gdk.Display.get_default();
            if (!display) {
                log(`[${this._device.Name}] Clipboard unavailable (no GDK display)`);
                return;
            }
            this._clipboard = Gtk.Clipboard.get_default(display);
            this._ownerChangeId = this._clipboard.connect('owner-change', () => {
                this._onLocalClipboardChanged();
            });
            // Seed current clipboard content without marking it as newly copied
            this._clipboard.request_text((_cb, text) => {
                if (text && this._lastContent === null) {
                    this._lastContent = text;
                }
            });
            log(`[${this._device.Name}] Clipboard watcher active`);
        } catch (e) {
            log(`[${this._device.Name}] Clipboard unavailable: ${e.message}`);
        }
    }

    onConnected() {
        if (!this._clipboard || !this._device.Paired || !this._device.isPluginEnabled('clipboard')) {
            return;
        }
        // Only sync on connect if the local clipboard actually changed since we last synced
        // with this device, and preserve the original copy timestamp instead of using Date.now().
        if (!this._lastContent || this._lastTimestamp === 0 || this._lastContent === this._lastSyncedContent) {
            return;
        }
        if (this._device.Connected && this._device.Paired) {
            this._lastSyncedContent = this._lastContent;
            this._device.sendPacket(
                Packet.createPacket('kdeconnect.clipboard.connect', {
                    content: this._lastContent,
                    timestamp: this._lastTimestamp,
                })
            );
        }
    }

    _onLocalClipboardChanged() {
        if (!this._clipboard) {
            return;
        }
        this._clipboard.request_text((_cb, text) => {
            if (!text || text === this._lastContent) {
                return;
            }
            this._lastContent = text;
            this._lastTimestamp = Date.now();
            if (!this._device.Connected || !this._device.Paired || !this._device.isPluginEnabled('clipboard')) {
                return;
            }
            this._lastSyncedContent = text;
            log(`[${this._device.Name}] Syncing local clipboard to phone (${text.length} chars)`);
            this._device.sendPacket(Packet.createPacket('kdeconnect.clipboard', { content: text }));
        });
    }

    handlePacket(packet) {
        const body = packet.body || {};
        if (typeof body.content !== 'string') {
            return;
        }

        if (packet.type === 'kdeconnect.clipboard.connect') {
            const remoteTs = typeof body.timestamp === 'number' ? body.timestamp : 0;
            if (remoteTs > 0 && remoteTs < this._lastTimestamp) {
                return;
            }
            this._lastTimestamp = remoteTs || Date.now();
        } else {
            this._lastTimestamp = Date.now();
        }

        this._lastSyncedContent = body.content;

        if (body.content === this._lastContent) {
            return;
        }

        this._lastContent = body.content;
        if (this._clipboard) {
            log(`[${this._device.Name}] Received clipboard from phone (${body.content.length} chars)`);
            this._clipboard.set_text(body.content, -1);
            this._clipboard.store();
        }
    }

    destroy() {
        if (this._clipboard && this._ownerChangeId) {
            this._clipboard.disconnect(this._ownerChangeId);
            this._ownerChangeId = 0;
        }
    }
};
