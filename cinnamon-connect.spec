Name:           cinnamon-connect
Version:        1.3.0
Release:        1%{?dist}
Summary:        Native KDE Connect implementation for the Cinnamon desktop

License:        MIT
URL:            https://github.com/tylerlmelton/cinnamon-connect
Source0:        %{url}/archive/v%{version}/%{name}-%{version}.tar.gz

BuildArch:      noarch

BuildRequires:  firewalld-filesystem
BuildRequires:  make
BuildRequires:  systemd-rpm-macros

Requires:       cinnamon
Requires:       cjs
Requires:       firewalld-filesystem
Requires:       glib2
Requires:       gtk3
Requires:       nemo
Requires:       openssl

Recommends:     gvfs
Recommends:     gvfs-fuse
Recommends:     xdotool
Recommends:     zenity

%description
A GSConnect-style KDE Connect daemon, Cinnamon panel applet, and Nemo
integration built with CJS, GLib/GIO, GTK3, and D-Bus.

Features include LAN discovery and TLS pairing, ping and Find My Phone,
battery status, two-way file sharing with Nemo right-click integration,
clipboard sync, phone notifications, MPRIS media control, remote input,
SFTP browsing via GVfs, SMS/calls, and custom Run Commands.

%prep
%autosetup -n %{name}-%{version}

%build
# Pure JavaScript/GJS (CJS) project; no compilation required.

%install
%make_install PREFIX=%{_prefix} SYSCONFDIR=%{_sysconfdir}
# Fedora uses firewalld; omit UFW profile directory so we don't ship unowned /etc/ufw paths
rm -rf %{buildroot}%{_sysconfdir}/ufw

%post
%systemd_user_post cinnamon-connect.service
%{?firewalld_reload}
if [ -x %{_bindir}/cinnamon-connect-firewall ]; then
    %{_bindir}/cinnamon-connect-firewall apply --quiet || :
fi

%preun
%systemd_user_preun cinnamon-connect.service
if [ "$1" -eq 0 ] && [ -x %{_bindir}/cinnamon-connect-firewall ]; then
    %{_bindir}/cinnamon-connect-firewall remove --quiet || :
fi

%postun
%{?firewalld_reload}

%files
%license LICENSE
%doc README.md
%{_bindir}/cinnamon-connect-send
%{_bindir}/cinnamon-connect-firewall
%{_datadir}/cinnamon-connect/
%{_datadir}/cinnamon/applets/cinnamon-connect@tylerlmelton/
%{_datadir}/nemo/actions/cinnamon-connect-send.nemo_action
%{_datadir}/dbus-1/services/org.cinnamon.Connect.service
%{_userunitdir}/cinnamon-connect.service
%{_prefix}/lib/firewalld/services/cinnamon-connect.xml
%config(noreplace) %{_sysconfdir}/xdg/autostart/cinnamon-connect.desktop

%changelog
* Fri Jan 01 2027 Tyler Melton <tylerlmelton@gmail.com> - 1.3.0-1
- Add automatic firewalld (Fedora) and ufw (Ubuntu/Debian) firewall setup.
- Add Fedora COPR RPM packaging (cinnamon-connect.spec, .copr/Makefile, build-rpm.sh).
