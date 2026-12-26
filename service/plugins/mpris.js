'use strict';

const { Gio, GLib } = imports.gi;
const Packet = imports.core.packet;

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_ROOT_IFACE = 'org.mpris.MediaPlayer2';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

var MprisPlugin = class MprisPlugin {
    constructor(device) {
        this._device = device;
        this._players = new Map(); // busName -> { busName, identity, playerProxy, propSignalId }
        this._nameOwnerSubId = 0;

        this._watchPlayers();
    }

    _watchPlayers() {
        try {
            // Watch for players appearing/disappearing on the session bus
            this._nameOwnerSubId = Gio.DBus.session.signal_subscribe(
                'org.freedesktop.DBus',
                'org.freedesktop.DBus',
                'NameOwnerChanged',
                '/org/freedesktop/DBus',
                null,
                Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    const [name, oldOwner, newOwner] = params.deep_unpack();
                    if (!name.startsWith(MPRIS_PREFIX)) {
                        return;
                    }
                    if (newOwner && !oldOwner) {
                        this._addPlayer(name);
                    } else if (!newOwner && oldOwner) {
                        this._removePlayer(name);
                    }
                }
            );

            // Discover already-running players
            Gio.DBus.session.call(
                'org.freedesktop.DBus',
                '/org/freedesktop/DBus',
                'org.freedesktop.DBus',
                'ListNames',
                null,
                null,
                Gio.DBusCallFlags.NONE,
                -1,
                null,
                (conn, res) => {
                    try {
                        const reply = conn.call_finish(res);
                        const [names] = reply.deep_unpack();
                        for (const name of names) {
                            if (name.startsWith(MPRIS_PREFIX)) {
                                this._addPlayer(name);
                            }
                        }
                    } catch (e) {
                        log(`[${this._device.Name}] MPRIS ListNames failed: ${e.message}`);
                    }
                }
            );
        } catch (e) {
            log(`[${this._device.Name}] MPRIS watcher failed: ${e.message}`);
        }
    }

    _addPlayer(busName) {
        if (this._players.has(busName)) {
            return;
        }

        // Fetch Identity from org.mpris.MediaPlayer2
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.NONE,
            null,
            busName,
            MPRIS_PATH,
            MPRIS_ROOT_IFACE,
            null,
            (_src, rootRes) => {
                let identity = busName.slice(MPRIS_PREFIX.length);
                try {
                    const rootProxy = Gio.DBusProxy.new_for_bus_finish(rootRes);
                    const idVar = rootProxy.get_cached_property('Identity');
                    if (idVar) {
                        identity = idVar.deep_unpack() || identity;
                    }
                } catch (_e) {
                    // Fallback to bus name suffix
                }

                Gio.DBusProxy.new_for_bus(
                    Gio.BusType.SESSION,
                    Gio.DBusProxyFlags.NONE,
                    null,
                    busName,
                    MPRIS_PATH,
                    MPRIS_PLAYER_IFACE,
                    null,
                    (_pSrc, playerRes) => {
                        try {
                            const playerProxy = Gio.DBusProxy.new_for_bus_finish(playerRes);
                            const entry = { busName, identity, playerProxy, propSignalId: 0 };
                            entry.propSignalId = playerProxy.connect('g-properties-changed', () => {
                                this._sendPlayerState(entry);
                            });
                            this._players.set(busName, entry);
                            log(`[${this._device.Name}] MPRIS player detected: ${identity}`);
                            this._sendPlayerList();
                            this._sendPlayerState(entry);
                        } catch (e) {
                            log(`[${this._device.Name}] Failed to attach MPRIS player ${busName}: ${e.message}`);
                        }
                    }
                );
            }
        );
    }

    _removePlayer(busName) {
        const entry = this._players.get(busName);
        if (!entry) {
            return;
        }
        if (entry.propSignalId) {
            entry.playerProxy.disconnect(entry.propSignalId);
        }
        this._players.delete(busName);
        log(`[${this._device.Name}] MPRIS player removed: ${entry.identity}`);
        this._sendPlayerList();
    }

    _findPlayerByIdentity(identity) {
        for (const entry of this._players.values()) {
            if (entry.identity === identity) {
                return entry;
            }
        }
        return null;
    }

    onConnected() {
        if (!this._device.Paired) {
            return;
        }
        this._sendPlayerList();
        for (const entry of this._players.values()) {
            this._sendPlayerState(entry);
        }
    }

    _sendPlayerList() {
        if (!this._device.Connected || !this._device.Paired || !this._device.isPluginEnabled('mpris')) {
            return;
        }
        const playerList = Array.from(this._players.values()).map(p => p.identity);
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.mpris', {
                playerList,
                supportAlbumArtPayload: false,
            })
        );
    }

    _getProp(proxy, name, fallback) {
        const v = proxy.get_cached_property(name);
        return v ? v.deep_unpack() : fallback;
    }

    _sendPlayerState(entry) {
        if (!this._device.Connected || !this._device.Paired || !this._device.isPluginEnabled('mpris')) {
            return;
        }
        const p = entry.playerProxy;
        const status = this._getProp(p, 'PlaybackStatus', 'Stopped');
        const metadata = this._getProp(p, 'Metadata', {}) || {};
        const volume = this._getProp(p, 'Volume', 1.0);

        const title = metadata['xesam:title'] ? metadata['xesam:title'].deep_unpack() : '';
        const album = metadata['xesam:album'] ? metadata['xesam:album'].deep_unpack() : '';
        let artist = '';
        if (metadata['xesam:artist']) {
            const rawArtist = metadata['xesam:artist'].deep_unpack();
            artist = Array.isArray(rawArtist) ? rawArtist.join(', ') : String(rawArtist);
        }
        const lengthUs = metadata['mpris:length'] ? Number(metadata['mpris:length'].deep_unpack()) : 0;

        const body = {
            player: entry.identity,
            isPlaying: status === 'Playing',
            canPlay: Boolean(this._getProp(p, 'CanPlay', true)),
            canPause: Boolean(this._getProp(p, 'CanPause', true)),
            canGoNext: Boolean(this._getProp(p, 'CanGoNext', true)),
            canGoPrevious: Boolean(this._getProp(p, 'CanGoPrevious', true)),
            canSeek: Boolean(this._getProp(p, 'CanSeek', false)),
            volume: Math.max(0, Math.min(100, Math.round(Number(volume) * 100))),
        };

        if (title) body.title = title;
        if (artist) body.artist = artist;
        if (album) body.album = album;
        if (lengthUs > 0) body.length = Math.round(lengthUs / 1000);

        this._device.sendPacket(Packet.createPacket('kdeconnect.mpris', body));
    }

    handlePacket(packet) {
        const body = packet.body || {};

        if (body.requestPlayerList) {
            this._sendPlayerList();
            return;
        }

        if (!body.player) {
            return;
        }

        const entry = this._findPlayerByIdentity(body.player);
        if (!entry) {
            this._sendPlayerList();
            return;
        }

        const proxy = entry.playerProxy;

        if (body.requestNowPlaying || body.requestVolume) {
            this._sendPlayerState(entry);
        }

        if (typeof body.action === 'string') {
            const allowed = ['Play', 'Pause', 'PlayPause', 'Stop', 'Next', 'Previous'];
            if (allowed.includes(body.action)) {
                log(`[${this._device.Name}] MPRIS ${entry.identity}: ${body.action}`);
                proxy.call(body.action, null, Gio.DBusCallFlags.NONE, -1, null, null);
            }
        }

        if (typeof body.setVolume === 'number') {
            const vol = Math.max(0.0, Math.min(1.0, body.setVolume / 100.0));
            Gio.DBus.session.call(
                entry.busName,
                MPRIS_PATH,
                'org.freedesktop.DBus.Properties',
                'Set',
                new GLib.Variant('(ssv)', [MPRIS_PLAYER_IFACE, 'Volume', new GLib.Variant('d', vol)]),
                null,
                Gio.DBusCallFlags.NONE,
                -1,
                null,
                null
            );
        }

        if (typeof body.Seek === 'number') {
            proxy.call('Seek', new GLib.Variant('(x)', [body.Seek]), Gio.DBusCallFlags.NONE, -1, null, null);
        }

        if (typeof body.SetPosition === 'number') {
            const metadata = this._getProp(proxy, 'Metadata', {}) || {};
            const trackId = metadata['mpris:trackid'] ? metadata['mpris:trackid'].deep_unpack() : null;
            if (trackId) {
                proxy.call(
                    'SetPosition',
                    new GLib.Variant('(ox)', [trackId, Math.round(body.SetPosition * 1000)]),
                    Gio.DBusCallFlags.NONE,
                    -1,
                    null,
                    null
                );
            }
        }
    }

    destroy() {
        if (this._nameOwnerSubId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerSubId);
            this._nameOwnerSubId = 0;
        }
        for (const entry of this._players.values()) {
            if (entry.propSignalId) {
                entry.playerProxy.disconnect(entry.propSignalId);
            }
        }
        this._players.clear();
    }
};
