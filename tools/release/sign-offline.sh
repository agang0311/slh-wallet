#!/bin/sh
# Manual publisher template. Run only by the key owner on the offline device.
# Requires an existing key. No passphrase or secret file belongs in arguments.
set -eu
if [ "$#" -ne 3 ] || [ "$1" != '--sign-offline' ]; then
    echo 'Usage: sh tools/release/sign-offline.sh --sign-offline DIST PRIMARY_FINGERPRINT' >&2
    exit 2
fi
case "$3" in
    *[!A-F0-9]*|'') echo 'Expected the full uppercase primary fingerprint' >&2; exit 2 ;;
esac
if [ "${#3}" -ne 40 ] && [ "${#3}" -ne 64 ]; then
    echo 'Invalid fingerprint length' >&2
    exit 2
fi
tools=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
dist=$(CDPATH= cd -- "$2" && pwd -P)
python3 -B "$tools/verify.py" "$dist" --checksums-only
# Keep pinentry interactive. Never supply secrets on the command line or stdin.
gpg --version
gpg --local-user "$3" --armor --detach-sign --digest-algo SHA256 \
    --output "$dist/SHA256SUMS.txt.asc" "$dist/SHA256SUMS.txt"
echo 'Verify the signed directory with the independently pinned public key before use.'
