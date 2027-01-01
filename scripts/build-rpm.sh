#!/usr/bin/env bash
set -euo pipefail
umask 0022

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/dist/rpm"
BUILD_BINARY=0
COPR_REPO=""

usage() {
    cat <<EOF
Usage: $(basename "$0") [options]

Build a Fedora SRPM (and optionally a binary RPM) from cinnamon-connect.spec,
or submit the SRPM to a Fedora COPR repository.

Options:
  --rpm                 Also build a local binary .noarch.rpm
  --copr USER/PROJECT   Submit the built SRPM to Fedora COPR via copr-cli
  -o, --outdir DIR      Output directory (default: dist/rpm)
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --rpm)
            BUILD_BINARY=1
            shift
            ;;
        --copr)
            COPR_REPO="$2"
            shift 2
            ;;
        -o|--outdir)
            OUT_DIR="$2"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 1
            ;;
    esac
done

if ! command -v rpmbuild >/dev/null 2>&1; then
    echo "Error: rpmbuild not found. Install rpm-build (sudo dnf install rpm-build)." >&2
    exit 1
fi

if [[ -n "${COPR_REPO}" ]] && ! command -v copr-cli >/dev/null 2>&1; then
    echo "Error: copr-cli not found. Install copr-cli (sudo dnf install copr-cli)." >&2
    exit 1
fi

mkdir -p "${OUT_DIR}"

echo "==> Building SRPM into ${OUT_DIR}"
make -C "${ROOT_DIR}" -f .copr/Makefile srpm outdir="${OUT_DIR}"

SRPM_PATH="$(ls -t "${OUT_DIR}"/cinnamon-connect-*.src.rpm | head -n1)"
echo "Built SRPM: ${SRPM_PATH}"

if [[ "${BUILD_BINARY}" -eq 1 ]]; then
    echo "==> Building binary RPM from ${SRPM_PATH}"
    WORK_DIR="$(mktemp -d)"
    trap 'rm -rf "${WORK_DIR}"' EXIT
    mkdir -p "${WORK_DIR}/tmp"
    rpmbuild --rebuild "${SRPM_PATH}" \
        --define "_topdir ${WORK_DIR}" \
        --define "_tmppath ${WORK_DIR}/tmp" \
        --define "_rpmdir ${OUT_DIR}"
    echo "Built RPM(s):"
    find "${OUT_DIR}" -maxdepth 2 -name 'cinnamon-connect-*.noarch.rpm' -print
fi

if [[ -n "${COPR_REPO}" ]]; then
    echo "==> Submitting ${SRPM_PATH} to COPR (${COPR_REPO})"
    copr-cli build "${COPR_REPO}" "${SRPM_PATH}"
fi
