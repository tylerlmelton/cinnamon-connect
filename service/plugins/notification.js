'use strict';

const { Gio } = imports.gi;
const Packet = imports.core.packet;
const Notify = imports.core.notify;

const NOTIFY_BUS = 'org.freedesktop.Notifications';
const NOTIFY_PATH = '/org/freedesktop/Notifications';

var NotificationPlugin = class NotificationPlugin {
    constructor(device) {
        this._device = device;
        this._phoneToDesktop = new Map(); // phoneId -> { desktopId, clearable }
        this._desktopToPhone = new Map(); // desktopId -> phoneId
        this._closedSubId = 0;

        this._subscribeClosed();
    }

    _subscribeClosed() {
        try {
            this._closedSubId = Gio.DBus.session.signal_subscribe(
                NOTIFY_BUS,
                NOTIFY_BUS,
                'NotificationClosed',
                NOTIFY_PATH,
                null,
                Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    const [desktopId, reason] = params.deep_unpack();
                    this._onDesktopNotificationClosed(desktopId, reason);
                }
            );
        } catch (e) {
            log(`[${this._device.Name}] Could not subscribe to NotificationClosed: ${e.message}`);
        }
    }

    onConnected() {
        if (!this._device.Paired) {
            return;
        }
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.notification.request', { request: true })
        );
    }

    handlePacket(packet) {
        const body = packet.body || {};
        const phoneId = body.id;
        if (!phoneId) {
            return;
        }

        // Notification dismissed on phone
        if (body.isCancel) {
            const entry = this._phoneToDesktop.get(phoneId);
            if (entry) {
                this._phoneToDesktop.delete(phoneId);
                this._desktopToPhone.delete(entry.desktopId);
                Notify.closeNotification(entry.desktopId);
            }
            return;
        }

        // Skip silent initial-sync notifications so we don't spam banners on reconnect
        if (body.silent) {
            return;
        }

        const appName = body.appName || this._device.Name;
        const title = body.title || appName;
        const text = body.text || body.ticker || '';
        const summary = body.title ? `${appName}: ${title}` : appName;
        const clearable = body.isClearable !== false;

        const existing = this._phoneToDesktop.get(phoneId);
        const replacesId = existing ? existing.desktopId : 0;

        log(`[${this._device.Name}] Phone notification: [${appName}] ${title}`);

        Notify.sendNotification(summary, text, 'phone-symbolic', replacesId, (desktopId) => {
            if (existing && existing.desktopId !== desktopId) {
                this._desktopToPhone.delete(existing.desktopId);
            }
            this._phoneToDesktop.set(phoneId, { desktopId, clearable });
            this._desktopToPhone.set(desktopId, phoneId);
        });
    }

    _onDesktopNotificationClosed(desktopId, reason) {
        const phoneId = this._desktopToPhone.get(desktopId);
        if (!phoneId) {
            return;
        }

        const entry = this._phoneToDesktop.get(phoneId);
        this._desktopToPhone.delete(desktopId);
        this._phoneToDesktop.delete(phoneId);

        // reason === 2 means explicitly dismissed by the user (not expired)
        if (reason === 2 && entry && entry.clearable &&
            this._device.Connected && this._device.Paired &&
            this._device.isPluginEnabled('notification')) {
            log(`[${this._device.Name}] Dismissing phone notification ${phoneId}`);
            this._device.sendPacket(
                Packet.createPacket('kdeconnect.notification.request', { cancel: phoneId })
            );
        }
    }

    destroy() {
        if (this._closedSubId) {
            Gio.DBus.session.signal_unsubscribe(this._closedSubId);
            this._closedSubId = 0;
        }
    }
};
