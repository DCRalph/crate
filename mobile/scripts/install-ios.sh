#!/usr/bin/env bash
#
# Builds a release copy of the app, signed for development, and installs it
# straight onto an iPhone. The copy carries its own JavaScript, so it runs
# without the bundler.
#
#   TEAM_ID=XXXXXXXXXX ./scripts/install-ios.sh [device]
#
# `ICLOUD=0` leaves out iCloud for settings, for when the team's profile can't
# carry the capability: a free account, or Xcode not signed in to the account.
#
# `TEAM_ID` is your Apple developer team. `device` is a devicectl name or UDID;
# without it the first available iPhone is used. Xcode makes the signing
# profile itself, which registers the app's identifier with the team the first
# time.
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/build-ios.sh

# The State column is matched from its start: a bare /available/ also matches "unavailable".
DEVICE="${1:-$(xcrun devicectl list devices 2>/dev/null | awk -F '   +' '$5 ~ /iPhone/ && $4 ~ /^available/ {print $3; exit}')}"
[ -n "$DEVICE" ] || fail "no available iPhone found: unlock it or plug it in, or pass a name or UDID"
echo "==> Installing to: $DEVICE"

archive
echo "==> Exporting"
export_archive debugging export

IPA="$(ls "$OUT/debugging"/*.ipa 2>/dev/null | head -1)"
[ -n "$IPA" ] || fail "the export produced no .ipa in $OUT/debugging"

echo "==> Installing $(basename "$IPA")"
xcrun devicectl device install app --device "$DEVICE" "$IPA" || fail "could not reach $DEVICE: unlock the phone and run this again"
echo "==> Done"
