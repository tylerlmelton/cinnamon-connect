'use strict';

const { Gio } = imports.gi;
const ByteArray = imports.byteArray;
const Packet = imports.core.packet;

// KDE Connect specialKey codes -> X11 KeySym names for xdotool
const SPECIAL_KEYS = {
    1: 'BackSpace',
    2: 'Tab',
    3: 'ISO_Left_Tab',
    4: 'Left',
    5: 'Up',
    6: 'Right',
    7: 'Down',
    8: 'Page_Up',
    9: 'Page_Down',
    10: 'Home',
    11: 'End',
    12: 'Return',
    13: 'Delete',
    14: 'Escape',
    15: 'Sys_Req',
    16: 'Scroll_Lock',
    21: 'F1',
    22: 'F2',
    23: 'F3',
    24: 'F4',
    25: 'F5',
    26: 'F6',
    27: 'F7',
    28: 'F8',
    29: 'F9',
    30: 'F10',
    31: 'F11',
    32: 'F12',
};

var MousepadPlugin = class MousepadPlugin {
    constructor(device) {
        this._device = device;
        this._proc = null;
        this._stdin = null;
    }

    onConnected() {
        if (!this._device.Paired) {
            return;
        }
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.mousepad.keyboardstate', { state: true })
        );
    }

    _ensureXdotool() {
        if (this._proc && this._stdin) {
            return true;
        }
        try {
            this._proc = Gio.Subprocess.new(
                ['xdotool', '-'],
                Gio.SubprocessFlags.STDIN_PIPE
            );
            this._stdin = this._proc.get_stdin_pipe();
            return true;
        } catch (e) {
            log(`[${this._device.Name}] Failed to start xdotool: ${e.message}`);
            this._proc = null;
            this._stdin = null;
            return false;
        }
    }

    _sendCmd(cmd) {
        if (!this._ensureXdotool()) {
            return;
        }
        try {
            this._stdin.write_all(ByteArray.fromString(`${cmd}\n`), null);
        } catch (e) {
            log(`[${this._device.Name}] xdotool write error: ${e.message}`);
            this.destroy();
        }
    }

    _withModifiers(body, keySym) {
        const mods = [];
        if (body.ctrl) mods.push('ctrl');
        if (body.alt) mods.push('alt');
        if (body.shift) mods.push('shift');
        if (body.super) mods.push('super');
        return mods.length > 0 ? `${mods.join('+')}+${keySym}` : keySym;
    }

    handlePacket(packet) {
        const body = packet.body || {};

        // Scroll
        if (body.scroll) {
            const dy = Number(body.dy || 0);
            if (dy > 0) {
                this._sendCmd('click 4');
            } else if (dy < 0) {
                this._sendCmd('click 5');
            }
            return;
        }

        // Relative pointer movement
        if (typeof body.dx === 'number' || typeof body.dy === 'number') {
            const dx = Math.round(body.dx || 0);
            const dy = Math.round(body.dy || 0);
            if (dx !== 0 || dy !== 0) {
                this._sendCmd(`mousemove_relative -- ${dx} ${dy}`);
            }
        }

        // Mouse button events
        if (body.singleclick) this._sendCmd('click 1');
        if (body.doubleclick) this._sendCmd('click --repeat 2 1');
        if (body.middleclick) this._sendCmd('click 2');
        if (body.rightclick) this._sendCmd('click 3');
        if (body.singlehold) this._sendCmd('mousedown 1');
        if (body.singlerelease) this._sendCmd('mouseup 1');

        // Special key
        if (typeof body.specialKey === 'number' && SPECIAL_KEYS[body.specialKey]) {
            const combo = this._withModifiers(body, SPECIAL_KEYS[body.specialKey]);
            this._sendCmd(`key ${combo}`);
            return;
        }

        // Regular key / text
        if (typeof body.key === 'string' && body.key.length > 0) {
            if (body.ctrl || body.alt || body.super) {
                const combo = this._withModifiers(body, body.key);
                this._sendCmd(`key ${combo}`);
            } else {
                const escaped = body.key.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                this._sendCmd(`type --clearmodifiers --delay 0 -- "${escaped}"`);
            }
        }
    }

    destroy() {
        if (this._stdin) {
            try { this._stdin.close(null); } catch (_e) {}
            this._stdin = null;
        }
        if (this._proc) {
            try { this._proc.force_exit(); } catch (_e) {}
            this._proc = null;
        }
    }
};
