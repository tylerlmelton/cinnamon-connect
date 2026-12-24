'use strict';

const { Gio, GLib } = imports.gi;

const NOTIFY_BUS = 'org.freedesktop.Notifications';
const NOTIFY_PATH = '/org/freedesktop/Notifications';

function sendNotification(summary, body, icon = 'phone-symbolic', replacesId = 0, callback = null) {
    try {
        Gio.DBus.session.call(
            NOTIFY_BUS,
            NOTIFY_PATH,
            NOTIFY_BUS,
            'Notify',
            new GLib.Variant('(susssasa{sv}i)', [
                'Cinnamon Connect', // app_name
                replacesId,         // replaces_id
                icon,               // app_icon
                summary,            // summary
                body,               // body
                [],                 // actions
                {},                 // hints
                -1,                 // expire_timeout (-1 = default)
            ]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                try {
                    const reply = conn.call_finish(res);
                    const [id] = reply.deep_unpack();
                    if (callback) {
                        callback(id);
                    }
                } catch (e) {
                    logError(e, 'Desktop notification failed');
                }
            }
        );
    } catch (e) {
        logError(e, 'Failed to send desktop notification');
    }
}

function closeNotification(id) {
    if (!id) {
        return;
    }
    try {
        Gio.DBus.session.call(
            NOTIFY_BUS,
            NOTIFY_PATH,
            NOTIFY_BUS,
            'CloseNotification',
            new GLib.Variant('(u)', [id]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            null
        );
    } catch (e) {
        logError(e, 'Failed to close desktop notification');
    }
}
