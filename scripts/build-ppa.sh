#!/usr/bin/env bash
set -euo pipefail
umask 0022

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG_NAME="cinnamon-connect"
OUT_DIR="${ROOT_DIR}/dist/ppa"

# Default target Ubuntu series
DEFAULT_SERIES=("noble" "resolute" "stonking" "tenacious")
SERIES_LIST=("${DEFAULT_SERIES[@]}")

# Auto-detect upstream version from applet metadata.json
VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
    "${ROOT_DIR}/applet/cinnamon-connect@tylerlmelton/metadata.json" | head -n1)"
PPA_REV="1"
UPLOAD_TARGET=""
GPG_KEY=""
UNSIGNED=0
INCLUDE_ORIG=1

usage() {
    cat <<EOF
Usage: $(basename "$0") [options]

Build Ubuntu PPA source packages (.dsc, .orig.tar.gz, .debian.tar.xz, _source.changes)
for one or more Ubuntu series, and optionally upload them with dput.

Options:
  -v, --version VERSION     Upstream version (default: ${VERSION})
  -r, --ppa-rev N           PPA revision number (default: ${PPA_REV})
  -s, --series "LIST"       Space-separated Ubuntu series
                            (default: "${DEFAULT_SERIES[*]}")
  -k, --key GPG_KEY_ID      GPG key ID to sign source packages
  -u, --upload PPA_TARGET   Upload via dput (e.g. ppa:tylerlmelton/cinnamon-connect)
      --no-orig             Pass -sd instead of -sa (use for subsequent PPA revisions
                            of an upstream version already uploaded to the PPA)
      --unsigned            Build unsigned source packages (-us -uc) for local testing
  -h, --help                Show this help message

Environment overrides:
  DEBFULLNAME / DEBEMAIL    Override changelog maintainer name and email
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        -v|--version)
            VERSION="$2"
            shift 2
            ;;
        -r|--ppa-rev)
            PPA_REV="$2"
            shift 2
            ;;
        -s|--series)
            read -r -a SERIES_LIST <<< "$2"
            shift 2
            ;;
        -k|--key)
            GPG_KEY="$2"
            shift 2
            ;;
        -u|--upload)
            UPLOAD_TARGET="$2"
            shift 2
            ;;
        --no-orig)
            INCLUDE_ORIG=0
            shift
            ;;
        --unsigned)
            UNSIGNED=1
            shift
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

if [[ -z "${VERSION}" ]]; then
    echo "Error: could not determine upstream version. Pass --version." >&2
    exit 1
fi

if ! command -v dpkg-buildpackage >/dev/null 2>&1; then
    echo "Error: dpkg-buildpackage not found. Install dpkg-dev (and devscripts)." >&2
    exit 1
fi

if [[ -n "${UPLOAD_TARGET}" ]] && ! command -v dput >/dev/null 2>&1; then
    echo "Error: dput not found. Install dput to use --upload." >&2
    exit 1
fi

if [[ -n "${UPLOAD_TARGET}" && "${UNSIGNED}" -eq 1 ]]; then
    echo "Error: cannot combine --upload with --unsigned (Launchpad requires GPG-signed uploads)." >&2
    exit 1
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

mkdir -p "${OUT_DIR}"

ORIG_TARBALL="${WORK_DIR}/${PKG_NAME}_${VERSION}.orig.tar.gz"
UPSTREAM_DIR="${WORK_DIR}/${PKG_NAME}-${VERSION}"

echo "==> Creating upstream orig tarball: ${PKG_NAME}_${VERSION}.orig.tar.gz"
mkdir -p "${UPSTREAM_DIR}"
tar -C "${ROOT_DIR}" \
    --exclude='./.git' \
    --exclude='./.git/*' \
    --exclude='./debian' \
    --exclude='./debian/*' \
    --exclude='./dist' \
    --exclude='./dist/*' \
    -cf - . | tar -C "${UPSTREAM_DIR}" -xf -

tar -C "${WORK_DIR}" -czf "${ORIG_TARBALL}" "${PKG_NAME}-${VERSION}"
cp -f "${ORIG_TARBALL}" "${OUT_DIR}/"

# Determine maintainer line for changelog
DEFAULT_MAINT="$(sed -n 's/^ -- \(.*\)  [A-Z][a-z][a-z], .*/\1/p' "${ROOT_DIR}/debian/changelog" | head -n1)"
if [[ -n "${DEBFULLNAME:-}" && -n "${DEBEMAIL:-}" ]]; then
    MAINTAINER="${DEBFULLNAME} <${DEBEMAIL}>"
else
    MAINTAINER="${DEFAULT_MAINT}"
fi
DATE_RFC2822="$(date -R)"

CHANGES_FILES=()

for SERIES in "${SERIES_LIST[@]}"; do
    DEB_VERSION="${VERSION}-1~ppa${PPA_REV}~${SERIES}1"
    SERIES_WORK="${WORK_DIR}/build-${SERIES}"
    SRC_DIR="${SERIES_WORK}/${PKG_NAME}-${VERSION}"

    echo "==> Building source package for ${SERIES} (${DEB_VERSION})"
    mkdir -p "${SERIES_WORK}"
    ln -s "${ORIG_TARBALL}" "${SERIES_WORK}/${PKG_NAME}_${VERSION}.orig.tar.gz"
    tar -C "${SERIES_WORK}" -xzf "${ORIG_TARBALL}"
    cp -r "${ROOT_DIR}/debian" "${SRC_DIR}/debian"

    # Rewrite the top changelog header for this Ubuntu series while preserving entries
    {
        echo "${PKG_NAME} (${DEB_VERSION}) ${SERIES}; urgency=medium"
        tail -n +2 "${ROOT_DIR}/debian/changelog"
    } > "${SRC_DIR}/debian/changelog"

    if [[ -n "${DEBFULLNAME:-}" && -n "${DEBEMAIL:-}" ]]; then
        sed -i "0,/^ -- .*  [A-Z][a-z][a-z], .*/s|| -- ${MAINTAINER}  ${DATE_RFC2822}|" \
            "${SRC_DIR}/debian/changelog"
    fi

    BUILD_ARGS=(-S -d -nc)
    if [[ "${INCLUDE_ORIG}" -eq 1 ]]; then
        BUILD_ARGS+=(-sa)
    else
        BUILD_ARGS+=(-sd)
    fi

    if [[ "${UNSIGNED}" -eq 1 ]]; then
        BUILD_ARGS+=(-us -uc)
    elif [[ -n "${GPG_KEY}" ]]; then
        BUILD_ARGS+=("-k${GPG_KEY}")
    fi

    (
        cd "${SRC_DIR}"
        dpkg-buildpackage "${BUILD_ARGS[@]}"
    )

    CHANGES_FILE="${PKG_NAME}_${DEB_VERSION}_source.changes"
    for f in \
        "${SERIES_WORK}/${PKG_NAME}_${DEB_VERSION}.dsc" \
        "${SERIES_WORK}/${PKG_NAME}_${DEB_VERSION}.debian.tar."* \
        "${SERIES_WORK}/${PKG_NAME}_${DEB_VERSION}_source.buildinfo" \
        "${SERIES_WORK}/${CHANGES_FILE}"; do
        if [[ -e "${f}" ]]; then
            cp -f "${f}" "${OUT_DIR}/"
        fi
    done

    CHANGES_FILES+=("${OUT_DIR}/${CHANGES_FILE}")
done

echo ""
echo "==> Source packages written to: ${OUT_DIR}"
ls -1 "${OUT_DIR}"

if [[ -n "${UPLOAD_TARGET}" ]]; then
    echo ""
    echo "==> Uploading to ${UPLOAD_TARGET}"
    for cf in "${CHANGES_FILES[@]}"; do
        dput "${UPLOAD_TARGET}" "${cf}"
    done
else
    echo ""
    echo "To upload to your Ubuntu PPA, run:"
    for cf in "${CHANGES_FILES[@]}"; do
        echo "  dput ppa:<your-launchpad-id>/<your-ppa-name> ${cf}"
    done
fi
