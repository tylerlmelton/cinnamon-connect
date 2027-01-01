#!/usr/bin/env bash
set -euo pipefail

# Configure firewalld (Fedora/RHEL) and/or ufw (Ubuntu/Debian/Mint) rules
# to allow Cinnamon Connect LAN discovery and device communication (TCP/UDP 1716-1764).

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "${SCRIPT_PATH}")"

FIREWALLD_SERVICE="cinnamon-connect"
FIREWALLD_PORT_RANGE="1716-1764"
FIREWALLD_SYS_XML="/usr/lib/firewalld/services/${FIREWALLD_SERVICE}.xml"
FIREWALLD_ETC_XML="/etc/firewalld/services/${FIREWALLD_SERVICE}.xml"

UFW_APP_NAME="Cinnamon Connect"
UFW_PROFILE_PATH="/etc/ufw/applications.d/cinnamon-connect"
UFW_TCP_RULE="1716:1764/tcp"
UFW_UDP_RULE="1716:1764/udp"

ACTION="apply"
QUIET=0

usage() {
    cat <<EOF
Usage: $(basename "$0") [apply|remove|status] [--quiet]

Configure firewall rules for Cinnamon Connect (TCP & UDP ports 1716-1764)
on Fedora (firewalld) and Ubuntu/Debian (ufw).

Commands:
  apply     Allow Cinnamon Connect traffic in detected firewall(s) (default)
  remove    Remove Cinnamon Connect rules from detected firewall(s)
  status    Show current firewall status for Cinnamon Connect

Options:
  -q, --quiet   Suppress informational output
  -h, --help    Show this help message
EOF
}

log_info() {
    if [[ "${QUIET}" -eq 0 ]]; then
        echo "$@"
    fi
}

log_warn() {
    echo "Warning: $*" >&2
}

for arg in "$@"; do
    case "${arg}" in
        apply|remove|status)
            ACTION="${arg}"
            ;;
        -q|--quiet)
            QUIET=1
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown argument: ${arg}" >&2
            usage >&2
            exit 1
            ;;
    esac
done

ensure_root() {
    if [[ "${EUID}" -eq 0 ]]; then
        return 0
    fi

    if [[ -t 0 ]] && command -v sudo >/dev/null 2>&1; then
        exec sudo "${SCRIPT_PATH}" "$@"
    elif [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && command -v pkexec >/dev/null 2>&1; then
        exec pkexec "${SCRIPT_PATH}" "$@"
    elif command -v sudo >/dev/null 2>&1; then
        exec sudo -n "${SCRIPT_PATH}" "$@"
    else
        echo "Root privileges are required to modify firewall rules." >&2
        echo "Run: sudo ${SCRIPT_PATH} ${ACTION}" >&2
        exit 1
    fi
}

find_bundled_file() {
    local name="$1"
    local candidate
    for candidate in \
        "${SCRIPT_DIR}/../data/${name}" \
        "/usr/share/cinnamon-connect/data/${name}"; do
        if [[ -f "${candidate}" ]]; then
            echo "${candidate}"
            return 0
        fi
    done
    return 1
}

firewalld_is_running() {
    command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1
}

firewalld_is_enabled() {
    command -v firewall-offline-cmd >/dev/null 2>&1 &&
        command -v systemctl >/dev/null 2>&1 &&
        systemctl is-enabled --quiet firewalld 2>/dev/null
}

apply_firewalld() {
    if ! command -v firewall-cmd >/dev/null 2>&1 && ! command -v firewall-offline-cmd >/dev/null 2>&1; then
        return 1
    fi

    # Ensure the firewalld service definition is installed if available
    if [[ ! -f "${FIREWALLD_SYS_XML}" && ! -f "${FIREWALLD_ETC_XML}" ]]; then
        local bundled_xml
        if bundled_xml="$(find_bundled_file "cinnamon-connect.xml")"; then
            install -D -m 0644 "${bundled_xml}" "${FIREWALLD_ETC_XML}"
        fi
    fi

    if firewalld_is_running; then
        if ! firewall-cmd --get-services 2>/dev/null | grep -qw "${FIREWALLD_SERVICE}"; then
            firewall-cmd --reload >/dev/null 2>&1 || true
        fi

        if firewall-cmd --get-services 2>/dev/null | grep -qw "${FIREWALLD_SERVICE}"; then
            firewall-cmd --permanent --add-service="${FIREWALLD_SERVICE}" >/dev/null
            firewall-cmd --add-service="${FIREWALLD_SERVICE}" >/dev/null
            log_info "firewalld: allowed service '${FIREWALLD_SERVICE}' (TCP/UDP ${FIREWALLD_PORT_RANGE})."
        else
            firewall-cmd --permanent --add-port="${FIREWALLD_PORT_RANGE}/tcp" --add-port="${FIREWALLD_PORT_RANGE}/udp" >/dev/null
            firewall-cmd --add-port="${FIREWALLD_PORT_RANGE}/tcp" --add-port="${FIREWALLD_PORT_RANGE}/udp" >/dev/null
            log_info "firewalld: allowed ports ${FIREWALLD_PORT_RANGE}/tcp and ${FIREWALLD_PORT_RANGE}/udp."
        fi
        return 0
    elif firewalld_is_enabled; then
        if firewall-offline-cmd --get-services 2>/dev/null | grep -qw "${FIREWALLD_SERVICE}"; then
            firewall-offline-cmd --add-service="${FIREWALLD_SERVICE}" >/dev/null
            log_info "firewalld (offline): allowed service '${FIREWALLD_SERVICE}' (TCP/UDP ${FIREWALLD_PORT_RANGE})."
        else
            firewall-offline-cmd --add-port="${FIREWALLD_PORT_RANGE}/tcp" --add-port="${FIREWALLD_PORT_RANGE}/udp" >/dev/null
            log_info "firewalld (offline): allowed ports ${FIREWALLD_PORT_RANGE}/tcp and ${FIREWALLD_PORT_RANGE}/udp."
        fi
        return 0
    else
        log_info "firewalld: installed but not active/enabled, skipping."
        return 0
    fi
}

remove_firewalld() {
    if ! command -v firewall-cmd >/dev/null 2>&1 && ! command -v firewall-offline-cmd >/dev/null 2>&1; then
        return 1
    fi

    if firewalld_is_running; then
        firewall-cmd --permanent --remove-service="${FIREWALLD_SERVICE}" >/dev/null 2>&1 || true
        firewall-cmd --remove-service="${FIREWALLD_SERVICE}" >/dev/null 2>&1 || true
        firewall-cmd --permanent --remove-port="${FIREWALLD_PORT_RANGE}/tcp" --remove-port="${FIREWALLD_PORT_RANGE}/udp" >/dev/null 2>&1 || true
        firewall-cmd --remove-port="${FIREWALLD_PORT_RANGE}/tcp" --remove-port="${FIREWALLD_PORT_RANGE}/udp" >/dev/null 2>&1 || true
        log_info "firewalld: removed Cinnamon Connect rules."
    elif firewalld_is_enabled; then
        firewall-offline-cmd --remove-service="${FIREWALLD_SERVICE}" >/dev/null 2>&1 || true
        firewall-offline-cmd --remove-port="${FIREWALLD_PORT_RANGE}/tcp" --remove-port="${FIREWALLD_PORT_RANGE}/udp" >/dev/null 2>&1 || true
        log_info "firewalld (offline): removed Cinnamon Connect rules."
    fi

    if [[ -f "${FIREWALLD_ETC_XML}" ]]; then
        rm -f "${FIREWALLD_ETC_XML}"
        if firewalld_is_running; then
            firewall-cmd --reload >/dev/null 2>&1 || true
        fi
    fi

    return 0
}

status_firewalld() {
    if ! command -v firewall-cmd >/dev/null 2>&1; then
        return 1
    fi

    if firewalld_is_running; then
        local services ports
        services="$(firewall-cmd --list-services 2>/dev/null || true)"
        ports="$(firewall-cmd --list-ports 2>/dev/null || true)"
        if echo "${services}" | grep -qw "${FIREWALLD_SERVICE}"; then
            echo "firewalld: active, service '${FIREWALLD_SERVICE}' is allowed"
        elif echo "${ports}" | grep -q "${FIREWALLD_PORT_RANGE}/tcp" && echo "${ports}" | grep -q "${FIREWALLD_PORT_RANGE}/udp"; then
            echo "firewalld: active, ports ${FIREWALLD_PORT_RANGE}/tcp and ${FIREWALLD_PORT_RANGE}/udp are allowed"
        else
            echo "firewalld: active, Cinnamon Connect is NOT allowed"
        fi
    else
        echo "firewalld: installed, not running"
    fi
    return 0
}

apply_ufw() {
    if ! command -v ufw >/dev/null 2>&1; then
        return 1
    fi

    # Install UFW application profile if not already installed by a package
    if [[ ! -f "${UFW_PROFILE_PATH}" ]]; then
        local bundled_ufw
        if bundled_ufw="$(find_bundled_file "cinnamon-connect.ufw")"; then
            install -D -m 0644 "${bundled_ufw}" "${UFW_PROFILE_PATH}"
        fi
    fi

    if [[ -f "${UFW_PROFILE_PATH}" ]]; then
        ufw app update "${UFW_APP_NAME}" >/dev/null 2>&1 || true
        ufw allow "${UFW_APP_NAME}" >/dev/null
        log_info "ufw: allowed application profile '${UFW_APP_NAME}' (TCP/UDP ${FIREWALLD_PORT_RANGE})."
    else
        ufw allow "${UFW_TCP_RULE}" comment "${UFW_APP_NAME}" >/dev/null
        ufw allow "${UFW_UDP_RULE}" comment "${UFW_APP_NAME}" >/dev/null
        log_info "ufw: allowed ${UFW_TCP_RULE} and ${UFW_UDP_RULE}."
    fi

    return 0
}

remove_ufw() {
    if ! command -v ufw >/dev/null 2>&1; then
        return 1
    fi

    ufw delete allow "${UFW_APP_NAME}" >/dev/null 2>&1 || true
    ufw delete allow "${UFW_TCP_RULE}" >/dev/null 2>&1 || true
    ufw delete allow "${UFW_UDP_RULE}" >/dev/null 2>&1 || true
    log_info "ufw: removed Cinnamon Connect rules."
    return 0
}

status_ufw() {
    if ! command -v ufw >/dev/null 2>&1; then
        return 1
    fi

    local out
    out="$(ufw status 2>/dev/null || true)"
    if echo "${out}" | grep -qi "^Status: active"; then
        if echo "${out}" | grep -qE "(${UFW_APP_NAME}|1716:1764)"; then
            echo "ufw: active, Cinnamon Connect is allowed"
        else
            echo "ufw: active, Cinnamon Connect is NOT allowed"
        fi
    else
        echo "ufw: installed, inactive"
    fi
    return 0
}

main() {
    if [[ "${ACTION}" == "apply" || "${ACTION}" == "remove" || "${ACTION}" == "status" ]]; then
        ensure_root "$@"
    fi

    local handled=0

    case "${ACTION}" in
        apply)
            if apply_firewalld; then handled=1; fi
            if apply_ufw; then handled=1; fi
            ;;
        remove)
            if remove_firewalld; then handled=1; fi
            if remove_ufw; then handled=1; fi
            ;;
        status)
            if status_firewalld; then handled=1; fi
            if status_ufw; then handled=1; fi
            ;;
    esac

    if [[ "${handled}" -eq 0 ]]; then
        log_info "No supported firewall (firewalld or ufw) detected."
    fi
}

main "$@"
