'use strict';

imports.gi.versions.Gtk = '3.0';
const { Gtk } = imports.gi;

const PLUGINS = [
    { id: 'share', icon: 'document-send-symbolic', label: 'File Sharing', desc: 'Send and receive files and URLs' },
    { id: 'clipboard', icon: 'edit-paste-symbolic', label: 'Clipboard Sync', desc: 'Two-way clipboard sync with your phone' },
    { id: 'notification', icon: 'preferences-desktop-notifications-symbolic', label: 'Phone Notifications', desc: 'Mirror phone notifications with dismiss sync' },
    { id: 'mpris', icon: 'audio-x-generic-symbolic', label: 'Media Control', desc: 'Control desktop media players from your phone' },
    { id: 'mousepad', icon: 'input-touchpad-symbolic', label: 'Remote Input', desc: 'Use your phone as a touchpad and keyboard' },
    { id: 'sftp', icon: 'folder-remote-symbolic', label: 'Browse Phone Files', desc: 'Mount phone storage via SFTP in Nemo' },
    { id: 'sms', icon: 'mail-unread-symbolic', label: 'SMS & Calls', desc: 'Incoming call alerts and SMS messaging window' },
    { id: 'runcommand', icon: 'utilities-terminal-symbolic', label: 'Run Commands', desc: 'Trigger custom Cinnamon commands from your phone' },
];

var SettingsWindow = class SettingsWindow {
    constructor(config, onCommandsChanged) {
        this._config = config;
        this._onCommandsChanged = onCommandsChanged;
        this._window = null;
        this._cmdListBox = null;
    }

    open() {
        if (this._window) {
            this._window.present();
            this._refreshCommands();
            return;
        }

        const win = new Gtk.Window({
            title: 'Cinnamon Connect Settings',
            default_width: 560,
            default_height: 540,
        });
        win.connect('destroy', () => {
            this._window = null;
            this._cmdListBox = null;
        });

        const notebook = new Gtk.Notebook({ margin: 8 });
        notebook.append_page(this._buildGeneralTab(), new Gtk.Label({ label: 'General & Plugins' }));
        notebook.append_page(this._buildCommandsTab(), new Gtk.Label({ label: 'Run Commands' }));

        win.add(notebook);
        win.show_all();
        this._window = win;
    }

    _buildGeneralTab() {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 10,
            margin: 12,
        });

        // Device Name row
        const nameRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
        nameRow.pack_start(new Gtk.Label({ label: 'Device Name:' }), false, false, 0);
        const nameEntry = new Gtk.Entry({ text: this._config.deviceName });
        const saveNameBtn = new Gtk.Button({ label: 'Save' });
        saveNameBtn.connect('clicked', () => {
            this._config.setDeviceName(nameEntry.get_text());
        });
        nameRow.pack_start(nameEntry, true, true, 0);
        nameRow.pack_end(saveNameBtn, false, false, 0);
        box.pack_start(nameRow, false, false, 0);

        box.pack_start(new Gtk.Separator({ orientation: Gtk.Orientation.HORIZONTAL }), false, false, 4);

        const header = new Gtk.Label({ xalign: 0 });
        header.set_markup('<b>Enabled Plugins</b>');
        box.pack_start(header, false, false, 0);

        const scroll = new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            shadow_type: Gtk.ShadowType.IN,
        });

        const listBox = new Gtk.ListBox({
            selection_mode: Gtk.SelectionMode.NONE,
        });
        listBox.set_header_func((row, before) => {
            if (before && !row.get_header()) {
                row.set_header(new Gtk.Separator({ orientation: Gtk.Orientation.HORIZONTAL }));
            }
        });

        for (const p of PLUGINS) {
            const listRow = new Gtk.ListBoxRow({ activatable: false });
            const row = new Gtk.Box({
                orientation: Gtk.Orientation.HORIZONTAL,
                spacing: 12,
                margin_top: 8,
                margin_bottom: 8,
                margin_start: 12,
                margin_end: 12,
            });

            const icon = new Gtk.Image({
                icon_name: p.icon,
                pixel_size: 20,
                valign: Gtk.Align.CENTER,
            });

            const textBox = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 2,
                valign: Gtk.Align.CENTER,
            });
            const title = new Gtk.Label({ xalign: 0 });
            title.set_markup(`<b>${p.label}</b>`);
            const subtitle = new Gtk.Label({ label: p.desc, xalign: 0 });
            subtitle.get_style_context().add_class('dim-label');
            textBox.pack_start(title, false, false, 0);
            textBox.pack_start(subtitle, false, false, 0);

            const toggle = new Gtk.Switch({
                active: this._config.isPluginEnabled(p.id),
                valign: Gtk.Align.CENTER,
            });
            toggle.connect('state-set', (_sw, state) => {
                this._config.setPluginEnabled(p.id, state);
                return false;
            });

            row.pack_start(icon, false, false, 0);
            row.pack_start(textBox, true, true, 0);
            row.pack_end(toggle, false, false, 0);
            listRow.add(row);
            listBox.add(listRow);
        }

        scroll.add(listBox);
        box.pack_start(scroll, true, true, 0);

        return box;
    }

    _buildCommandsTab() {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 8,
            margin: 12,
        });

        const scroll = new Gtk.ScrolledWindow();
        this._cmdListBox = new Gtk.ListBox({ selection_mode: Gtk.SelectionMode.NONE });
        scroll.add(this._cmdListBox);
        box.pack_start(scroll, true, true, 0);

        const addRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
        const nameEntry = new Gtk.Entry({ placeholder_text: 'Label (e.g. Open Terminal)' });
        const cmdEntry = new Gtk.Entry({ placeholder_text: 'Command (e.g. gnome-terminal)' });
        const addBtn = new Gtk.Button({ label: 'Add' });

        addBtn.connect('clicked', () => {
            const name = nameEntry.get_text().trim();
            const command = cmdEntry.get_text().trim();
            if (!name || !command) return;

            const commands = Object.assign({}, this._config.getCommands());
            const key = `cmd_${Date.now()}`;
            commands[key] = { name, command };
            this._config.setCommands(commands);
            nameEntry.set_text('');
            cmdEntry.set_text('');
            this._refreshCommands();
            if (this._onCommandsChanged) {
                this._onCommandsChanged();
            }
        });

        addRow.pack_start(nameEntry, true, true, 0);
        addRow.pack_start(cmdEntry, true, true, 0);
        addRow.pack_end(addBtn, false, false, 0);
        box.pack_end(addRow, false, false, 0);

        this._refreshCommands();
        return box;
    }

    _refreshCommands() {
        if (!this._cmdListBox) return;

        for (const child of this._cmdListBox.get_children()) {
            this._cmdListBox.remove(child);
        }

        const commands = this._config.getCommands();
        for (const [key, entry] of Object.entries(commands)) {
            const row = new Gtk.ListBoxRow();
            const hbox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8, margin: 6 });
            const label = new Gtk.Label({
                label: `${entry.name}  —  ${entry.command}`,
                xalign: 0,
                ellipsize: 3, // Pango.EllipsizeMode.END
            });
            const delBtn = new Gtk.Button({ label: 'Remove' });
            delBtn.connect('clicked', () => {
                const updated = Object.assign({}, this._config.getCommands());
                delete updated[key];
                this._config.setCommands(updated);
                this._refreshCommands();
                if (this._onCommandsChanged) {
                    this._onCommandsChanged();
                }
            });
            hbox.pack_start(label, true, true, 0);
            hbox.pack_end(delBtn, false, false, 0);
            row.add(hbox);
            this._cmdListBox.add(row);
        }

        this._cmdListBox.show_all();
    }
};
