# Cinnamon Connect

A native, GSConnect-style **KDE Connect** implementation for the **Cinnamon** desktop, built with **CJS** (Cinnamon JavaScript), **GLib/GIO**, **GTK3**, and **D-Bus**.

## Architecture

- **`service/`** — Standalone background daemon (`org.cinnamon.Connect`) handling UDP discovery, TLS encryption, TOFU certificate pairing, and all KDE Connect plugins outside the Cinnamon compositor process.
- **`applet/cinnamon-connect@tylerlmelton/`** — Lightweight Cinnamon panel applet talking to the daemon over D-Bus.
- **`data/` & `scripts/`** — D-Bus activation, `systemd --user` unit, XDG autostart, and Nemo right-click integration.

## Features

- **Discovery & TLS Pairing** — UDP port `1716` + TCP/TLS (`1716–1764`) with self-signed X.509 certificate pinning, interactive GTK3 pairing approval, and unicast auto-reconnect.
- **Ping & Find My Phone** — Send/receive pings and ring your phone from the panel.
- **Battery Status** — Live battery percentage and charging indicator in the applet.
- **Two-Way File Sharing + Nemo Action** — Right-click any file in Nemo → **Send to Phone (Cinnamon Connect)**, or share files from your phone straight into `~/Downloads`.
- **Two-Way Clipboard Sync** — Syncs clipboard text between Cinnamon and your phone.
- **Phone Notifications** — Mirrors phone notifications natively in Cinnamon with two-way dismiss sync.
- **Media Control (MPRIS)** — Control desktop media players (browsers, Spotify, VLC, etc.) from your phone.
- **Remote Input** — Use your phone as a wireless touchpad and keyboard (`xdotool`).
- **Browse Phone Files (SFTP)** — Mounts your phone's storage via GVfs and opens it directly in Nemo.
- **SMS & Calls** — Incoming call/SMS notifications and a GTK3 messaging window.
- **Run Commands** — Trigger custom Cinnamon commands (Lock Screen, Suspend, Toggle Mute, Screenshot, or your own) from your phone.
- **Settings UI** — Native GTK3 window to change Device Name, toggle plugins, and manage Run Commands.

## Requirements

- Cinnamon desktop (`cjs`, `nemo`)
- `openssl` (auto-generates your device's TLS certificate on first run)
- `xdotool` (for Remote Input / Touchpad)
- `zenity` (optional, for the applet's **Send File…** file picker)

### Firewall (Fedora `firewalld` & Ubuntu/Debian `ufw`)
Cinnamon Connect uses **UDP and TCP ports `1716–1764`** on your local network.
- **Automatic setup**: Installing the `.deb` package or running `./scripts/install-dev.sh` automatically installs the `firewalld` service definition (`/usr/lib/firewalld/services/cinnamon-connect.xml`) and UFW application profile (`/etc/ufw/applications.d/cinnamon-connect`) and applies the allow rules for whichever firewall is present.
- **Manual / re-apply**: You can manage rules anytime from **Settings → General & Plugins → Apply Firewall Rules**, or via CLI:
  ```bash
  sudo cinnamon-connect-firewall apply   # or ./scripts/setup-firewall.sh apply
  sudo cinnamon-connect-firewall status
  sudo cinnamon-connect-firewall remove
  ```
- If you use another firewall (such as Safing Portmaster), allow incoming/LAN connections on TCP/UDP `1716–1764` for `cjs`. Stop `kdeconnectd` or `valent` if another KDE Connect daemon is already using port `1716`.

## Install

### Option 1: `.deb` Package (Recommended)
Download `cinnamon-connect_1.3.0_all.deb` from the [Releases](https://github.com/tylerlmelton/cinnamon-connect/releases) page and install it:

```bash
sudo apt install ./cinnamon-connect_1.3.0_all.deb
```

### Option 2: From Source (Dev Install)
```bash
git clone https://github.com/tylerlmelton/cinnamon-connect.git
cd cinnamon-connect
./scripts/install-dev.sh
```

Then add **Cinnamon Connect** to your panel via **System Settings → Applets**.

### Build the `.deb` Locally
```bash
./scripts/build-deb.sh 1.3.0
```

### Build & Upload to an Ubuntu PPA
Prerequisites on the build machine: `dpkg-dev`, `dput`, and a GPG key registered with your Launchpad account (matching the maintainer email in `debian/changelog` or `DEBFULLNAME`/`DEBEMAIL`).

Build signed source packages for `noble`, `resolute`, `stonking`, and `tenacious` into `dist/ppa/`:
```bash
./scripts/build-ppa.sh
```

Or build and upload directly to your Launchpad PPA:
```bash
./scripts/build-ppa.sh --upload ppa:<your-launchpad-id>/<your-ppa-name>
```

To test source package generation locally without GPG signing:
```bash
./scripts/build-ppa.sh --unsigned
```

### Build for Fedora / COPR (RPM & SRPM)
The repository includes [cinnamon-connect.spec](cinnamon-connect.spec) and [.copr/Makefile](.copr/Makefile) for direct Fedora COPR `make_srpm` builds:

1. In [Fedora COPR](https://copr.fedorainfracloud.org/), create a project and enable your target Fedora chroots.
2. Add a new package with **SCM**:
   - **Clone URL**: `https://github.com/tylerlmelton/cinnamon-connect.git`
   - **Build SRPM with**: `make_srpm`
3. Trigger a build (or enable the GitHub webhook for automatic rebuilds on push).

To build an SRPM or local `.noarch.rpm` on Fedora:
```bash
./scripts/build-rpm.sh          # builds dist/rpm/cinnamon-connect-*.src.rpm
./scripts/build-rpm.sh --rpm    # also builds dist/rpm/noarch/cinnamon-connect-*.noarch.rpm
./scripts/build-rpm.sh --copr <copr-user>/cinnamon-connect
```

## Uninstall

```bash
./scripts/uninstall.sh
```

## Useful Commands

```bash
systemctl --user status cinnamon-connect
systemctl --user restart cinnamon-connect
journalctl --user -u cinnamon-connect -f
```

## License

[MIT](LICENSE)
