#!/usr/bin/env bash
#
# Builds a release copy of the app and sends it to App Store Connect, where
# TestFlight has it once Apple has processed it.
#
#   TEAM_ID=XXXXXXXXXX ./scripts/testflight.sh             iPhone and iPad
#   EXPO_TV=1 TEAM_ID=XXXXXXXXXX ./scripts/testflight.sh   Apple TV
#
# Xcode must be signed in to the team, and the app must exist in App Store
# Connect. The build number is made the next free one by itself; the version is
# the one in package.json.
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/build-ios.sh

archive
echo "==> Uploading"
export_archive app-store-connect upload
echo "==> Done"
