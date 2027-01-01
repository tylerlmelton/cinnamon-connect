'use strict';

imports.gi.versions.Gtk = '3.0';
const { Gio, GLib, Gtk } = imports.gi;

const PLUGINS = [
    { id: 'share', icon: 'document-send-symbolic', label: 'File Sharing', desc: 'Send and receive files and URLs' },
    { id: 'clipboard', icon: 'edit-paste-symbolic', label: 'Clipboard Sync', desc: 'Two-way clipboard sync with paired devices' },
    { id: 'notification', icon: 'preferences-desktop-notifications-symbolic', label: 'Phone Notifications', desc: 'Mirror notifications with dismiss sync' },
    { id: 'mpris', icon: 'audio-x-generic-symbolic', label: 'Media Control', desc: 'Control desktop media players remotely' },
    { id: 'mousepad', icon: 'input-touchpad-symbolic', label: 'Remote Input', desc: 'Use a paired device as a touchpad and keyboard' },
    { id: 'sftp', icon: 'folder-remote-symbolic', label: 'Browse Phone Files', desc: 'Mount remote storage via SFTP in Nemo' },
    { id: 'sms', icon: 'mail-unread-symbolic', label: 'SMS & Calls', desc: 'Incoming call alerts and SMS messaging window' },
    { id: 'runcommand', icon: 'utilities-terminal-symbolic', label: 'Run Commands', desc: 'Trigger custom Cinnamon commands remotely' },
];

var SettingsWindow = class SettingsWindow {
    constructor(config, onCommandsChanged, onPluginChanged) {
        this._config = config;
        this._onCommandsChanged = onCommandsChanged;
        this._onPluginChanged = onPluginChanged;
        this._window = null;
        this._notebook = null;
        this._cmdListBox = null;
        this._deviceCombo = null;
        this._resetBtn = null;
        this._scopeHintLabel = null;
        this._pluginSwitches = new Map();
        this._updatingSwitches = false;
        this._selectedDeviceId = '';
    }

    open(deviceId = null) {
        if (this._window) {
            this._refreshDeviceList(deviceId !== null ? deviceId : this._selectedDeviceId);
            this._refreshCommands();
            if (deviceId && this._notebook) {
                this._notebook.set_current_page(0);
            }
            this._window.present();
            return;
        }

        const win = new Gtk.Window({
            title: 'Cinnamon Connect Settings',
            default_width: 580,
            default_height: 580,
        });
        win.connect('destroy', () => {
            this._window = null;
            this._notebook = null;
            this._cmdListBox = null;
            this._deviceCombo = null;
            this._resetBtn = null;
            this._scopeHintLabel = null;
            this._pluginSwitches.clear();
        });

        const notebook = new Gtk.Notebook({ margin: 8 });
        notebook.append_page(this._buildGeneralTab(), new Gtk.Label({ label: 'General & Plugins' }));
        notebook.append_page(this._buildCommandsTab(), new Gtk.Label({ label: 'Run Commands' }));
        this._notebook = notebook;

        this._refreshDeviceList(deviceId || '');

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

        // Firewall configuration row (firewalld / ufw)
        const fwRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
        fwRow.pack_start(new Gtk.Label({ label: 'Firewall:' }), false, false, 0);
        const fwStatusLabel = new Gtk.Label({
            label: 'Allow TCP/UDP 1716–1764 (firewalld / UFW)',
            xalign: 0,
        });
        fwStatusLabel.get_style_context().add_class('dim-label');
        const fwBtn = new Gtk.Button({ label: 'Apply Firewall Rules' });
        fwBtn.connect('clicked', () => this._applyFirewallRules(fwBtn, fwStatusLabel));
        fwRow.pack_start(fwStatusLabel, true, true, 0);
        fwRow.pack_end(fwBtn, false, false, 0);
        box.pack_start(fwRow, false, false, 0);

        box.pack_start(new Gtk.Separator({ orientation: Gtk.Orientation.HORIZONTAL }), false, false, 4);

        const header = new Gtk.Label({ xalign: 0 });
        header.set_markup('<b>Enabled Plugins</b>');
        box.pack_start(header, false, false, 0);

        // Per-device plugin scope selector
        const scopeRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
        scopeRow.pack_start(new Gtk.Label({ label: 'Device:' }), false, false, 0);

        this._deviceCombo = new Gtk.ComboBoxText();
        this._deviceCombo.connect('changed', () => {
            if (this._updatingSwitches) return;
            this._selectedDeviceId = this._deviceCombo.get_active_id() || '';
            this._syncPluginSwitches();
        });
        scopeRow.pack_start(this._deviceCombo, true, true, 0);

        this._resetBtn = new Gtk.Button({ label: 'Reset to Defaults' });
        this._resetBtn.connect('clicked', () => {
            if (!this._selectedDeviceId) return;
            this._config.resetDevicePlugins(this._selectedDeviceId);
            this._syncPluginSwitches();
            if (this._onPluginChanged) {
                for (const p of PLUGINS) {
                    this._onPluginChanged(this._selectedDeviceId, p.id);
                }
            }
        });
        scopeRow.pack_end(this._resetBtn, false, false, 0);
        box.pack_start(scopeRow, false, false, 0);

        this._scopeHintLabel = new Gtk.Label({ xalign: 0 });
        this._scopeHintLabel.get_style_context().add_class('dim-label');
        box.pack_start(this._scopeHintLabel, false, false, 0);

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

        this._pluginSwitches.clear();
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
                if (this._updatingSwitches) return false;
                if (this._selectedDeviceId) {
                    this._config.setDevicePluginEnabled(this._selectedDeviceId, p.id, state);
                } else {
                    this._config.setPluginEnabled(p.id, state);
                }
                this._updateScopeHint();
                if (this._onPluginChanged) {
                    this._onPluginChanged(this._selectedDeviceId || null, p.id);
                }
                return false;
            });
            this._pluginSwitches.set(p.id, toggle);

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

    _findFirewallScript() {
        const candidates = [
            '/usr/bin/cinnamon-connect-firewall',
            GLib.build_filenamev([
                GLib.path_get_dirname(imports.system.programInvocationName),
                '..',
                'scripts',
                'setup-firewall.sh',
            ]),
        ];
        for (const path of candidates) {
            if (GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE)) {
                return path;
            }
        }
        return null;
    }

    _applyFirewallRules(button, statusLabel) {
        const script = this._findFirewallScript();
        if (!script) {
            statusLabel.set_text('Firewall helper script not found.');
            return;
        }

        const pkexec = GLib.find_program_in_path('pkexec');
        if (!pkexec) {
            statusLabel.set_text('pkexec not found. Run: sudo cinnamon-connect-firewall apply');
            return;
        }

        button.set_sensitive(false);
        statusLabel.set_text('Applying firewall rules…');

        try {
            const proc = Gio.Subprocess.new(
                [pkexec, script, 'apply'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            proc.communicate_utf8_async(null, null, (p, res) => {
                button.set_sensitive(true);
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    if (p.get_successful()) {
                        const msg = (stdout || '').trim().split('\n').pop() || 'Firewall rules applied.';
                        statusLabel.set_text(msg);
                    } else {
                        const err = (stderr || '').trim().split('\n').pop() || 'Cancelled or failed.';
                        statusLabel.set_text(err);
                    }
                } catch (e) {
                    statusLabel.set_text(`Failed: ${e.message}`);
                }
            });
        } catch (e) {
            button.set_sensitive(true);
            statusLabel.set_text(`Failed to launch pkexec: ${e.message}`);
        }
    }

    _refreshDeviceList(targetDeviceId = '') {
        if (!this._deviceCombo) return;

        this._updatingSwitches = true;
        this._deviceCombo.remove_all();
        this._deviceCombo.append('', 'Default (All Devices)');

        const trusted = this._config.getTrustedDevices();
        const entries = Object.entries(trusted).sort((a, b) => {
            const nameA = (a[1].name || a[0]).toLowerCase();
            const nameB = (b[1].name || b[0]).toLowerCase();
            return nameA.localeCompare(nameB);
        });

        let hasTarget = false;
        for (const [id, info] of entries) {
            const devName = info.name || id;
            const devType = info.type ? ` (${info.type})` : '';
            this._deviceCombo.append(id, `${devName}${devType}`);
            if (id === targetDeviceId) {
                hasTarget = true;
            }
        }

        this._selectedDeviceId = hasTarget ? targetDeviceId : '';
        this._deviceCombo.set_active_id(this._selectedDeviceId);
        this._updatingSwitches = false;

        this._syncPluginSwitches();
    }

    _syncPluginSwitches() {
        this._updatingSwitches = true;
        const devId = this._selectedDeviceId || null;
        for (const [pluginId, toggle] of this._pluginSwitches.entries()) {
            const enabled = this._config.isPluginEnabled(pluginId, devId);
            if (toggle.get_active() !== enabled) {
                toggle.set_active(enabled);
            }
        }
        this._updatingSwitches = false;
        this._updateScopeHint();
    }

    _updateScopeHint() {
        if (!this._scopeHintLabel || !this._resetBtn) return;

        if (!this._selectedDeviceId) {
            this._resetBtn.set_sensitive(false);
            this._scopeHintLabel.set_text('Applies to all paired devices unless overridden per device.');
            return;
        }

        const hasOverrides = this._config.hasDevicePluginOverrides(this._selectedDeviceId);
        this._resetBtn.set_sensitive(hasOverrides);
        if (hasOverrides) {
            this._scopeHintLabel.set_text('Using custom plugin settings for this device (overrides defaults).');
        } else {
            this._scopeHintLabel.set_text('Inheriting default plugin settings. Toggle any switch to customize for this device.');
        }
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
