'use strict';

imports.gi.versions.Gtk = '3.0';
const { Gtk } = imports.gi;
const Packet = imports.core.packet;
const Notify = imports.core.notify;

var SmsPlugin = class SmsPlugin {
    constructor(device) {
        this._device = device;
        this._threads = new Map(); // threadId -> { threadId, address, lastDate, messages: Map }
        this._notifiedIds = new Set();
        this._startedAt = Date.now();
        this._window = null;
        this._threadListBox = null;
        this._messageView = null;
        this._phoneEntry = null;
        this._msgEntry = null;
        this._selectedThreadId = null;
    }

    handleTelephonyPacket(packet) {
        const body = packet.body || {};
        if (body.isCancel) {
            return;
        }
        const sender = body.contactName || body.phoneNumber || 'Unknown';

        if (body.event === 'ringing') {
            Notify.sendNotification('Incoming Call', `${sender} is calling (${this._device.Name})`, 'call-start-symbolic');
        } else if (body.event === 'missedCall') {
            Notify.sendNotification('Missed Call', `Missed call from ${sender} (${this._device.Name})`, 'call-missed-symbolic');
        } else if (body.event === 'sms') {
            const text = body.messageBody || '';
            Notify.sendNotification(`SMS from ${sender}`, text, 'mail-unread-symbolic');
        }
    }

    handleMessagesPacket(packet) {
        const body = packet.body || {};
        const messages = Array.isArray(body.messages) ? body.messages : [];
        if (messages.length === 0) {
            return;
        }

        for (const msg of messages) {
            const threadId = msg.thread_id;
            if (threadId === undefined || threadId === null) {
                continue;
            }
            const address = (Array.isArray(msg.addresses) && msg.addresses[0] && msg.addresses[0].address)
                ? msg.addresses[0].address
                : 'Unknown';

            let thread = this._threads.get(threadId);
            if (!thread) {
                thread = { threadId, address, lastDate: 0, messages: new Map() };
                this._threads.set(threadId, thread);
            }
            const date = Number(msg.date || 0);
            if (date > thread.lastDate) {
                thread.lastDate = date;
            }
            const msgId = String(msg._id || `${date}_${msg.body}`);
            const isNew = !thread.messages.has(msgId);
            thread.messages.set(msgId, {
                date,
                body: msg.body || '',
                type: Number(msg.type || 1), // 1 = received, 2 = sent
                address,
            });

            // Notify for genuinely new incoming SMS received after daemon startup
            if (isNew && Number(msg.type) === 1 && date > this._startedAt && !this._notifiedIds.has(msgId)) {
                this._notifiedIds.add(msgId);
                Notify.sendNotification(`SMS from ${address}`, msg.body || '', 'mail-unread-symbolic');
            }
        }

        this._refreshWindow();
    }

    requestConversations() {
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.sms.request_conversations', {})
        );
    }

    requestConversation(threadId) {
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.sms.request_conversation', {
                threadID: threadId,
                numberToRequest: 25,
            })
        );
    }

    sendSms(phoneNumber, message) {
        const number = (phoneNumber || '').trim();
        const text = (message || '').trim();
        if (!number || !text) {
            return;
        }
        log(`[${this._device.Name}] Sending SMS to ${number}`);
        this._device.sendPacket(
            Packet.createPacket('kdeconnect.sms.request', {
                version: 2,
                addresses: [{ address: number }],
                messageBody: text,
            })
        );
    }

    openWindow() {
        if (this._window) {
            this._window.present();
            this.requestConversations();
            return;
        }

        const win = new Gtk.Window({
            title: `SMS — ${this._device.Name}`,
            default_width: 680,
            default_height: 460,
        });
        win.connect('destroy', () => {
            this._window = null;
            this._threadListBox = null;
            this._messageView = null;
            this._phoneEntry = null;
            this._msgEntry = null;
        });

        const paned = new Gtk.Paned({ orientation: Gtk.Orientation.HORIZONTAL });
        paned.set_position(210);

        // Left: conversations list
        const leftScroll = new Gtk.ScrolledWindow();
        this._threadListBox = new Gtk.ListBox();
        this._threadListBox.connect('row-selected', (_box, row) => {
            if (!row || row._threadId === undefined) return;
            this._selectedThreadId = row._threadId;
            const thread = this._threads.get(row._threadId);
            if (thread && this._phoneEntry) {
                this._phoneEntry.set_text(thread.address);
            }
            this.requestConversation(row._threadId);
            this._renderMessages();
        });
        leftScroll.add(this._threadListBox);
        paned.pack1(leftScroll, false, false);

        // Right: recipient + messages + compose bar
        const rightBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            margin: 8,
        });

        const topBar = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
        this._phoneEntry = new Gtk.Entry({ placeholder_text: 'Phone number…' });
        const refreshBtn = new Gtk.Button({ label: 'Refresh' });
        refreshBtn.connect('clicked', () => this.requestConversations());
        topBar.pack_start(this._phoneEntry, true, true, 0);
        topBar.pack_end(refreshBtn, false, false, 0);
        rightBox.pack_start(topBar, false, false, 0);

        const msgScroll = new Gtk.ScrolledWindow();
        this._messageView = new Gtk.TextView({
            editable: false,
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            left_margin: 6,
            right_margin: 6,
            top_margin: 6,
            bottom_margin: 6,
        });
        msgScroll.add(this._messageView);
        rightBox.pack_start(msgScroll, true, true, 0);

        const composeBar = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
        this._msgEntry = new Gtk.Entry({ placeholder_text: 'Type a message…' });
        const sendBtn = new Gtk.Button({ label: 'Send' });

        const doSend = () => {
            const num = this._phoneEntry.get_text();
            const txt = this._msgEntry.get_text();
            if (!num.trim() || !txt.trim()) return;
            this.sendSms(num, txt);
            this._msgEntry.set_text('');
            if (this._selectedThreadId !== null) {
                const thread = this._threads.get(this._selectedThreadId);
                if (thread) {
                    const now = Date.now();
                    thread.lastDate = now;
                    thread.messages.set(`local_${now}`, {
                        date: now,
                        body: txt,
                        type: 2,
                        address: num,
                    });
                    this._refreshWindow();
                }
            }
        };

        sendBtn.connect('clicked', doSend);
        this._msgEntry.connect('activate', doSend);
        composeBar.pack_start(this._msgEntry, true, true, 0);
        composeBar.pack_end(sendBtn, false, false, 0);
        rightBox.pack_end(composeBar, false, false, 0);

        paned.pack2(rightBox, true, false);
        win.add(paned);
        win.show_all();

        this._window = win;
        this._refreshWindow();
        this.requestConversations();
    }

    _refreshWindow() {
        if (!this._window || !this._threadListBox) {
            return;
        }

        for (const child of this._threadListBox.get_children()) {
            this._threadListBox.remove(child);
        }

        const sortedThreads = Array.from(this._threads.values()).sort(
            (a, b) => b.lastDate - a.lastDate
        );

        for (const thread of sortedThreads) {
            const row = new Gtk.ListBoxRow();
            row._threadId = thread.threadId;
            const dateStr = thread.lastDate > 0
                ? new Date(thread.lastDate).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                : '';
            const label = new Gtk.Label({
                label: dateStr ? `${thread.address}\n${dateStr}` : thread.address,
                xalign: 0,
                margin: 8,
            });
            row.add(label);
            this._threadListBox.add(row);
        }

        this._threadListBox.show_all();
        this._renderMessages();
    }

    _renderMessages() {
        if (!this._messageView || this._selectedThreadId === null) {
            return;
        }
        const thread = this._threads.get(this._selectedThreadId);
        if (!thread) {
            return;
        }

        const sorted = Array.from(thread.messages.values()).sort((a, b) => a.date - b.date);
        const lines = sorted.map(m => {
            const who = m.type === 2 ? 'Me' : thread.address;
            return `${who}: ${m.body}`;
        });

        this._messageView.get_buffer().set_text(lines.join('\n\n'), -1);
    }
};
