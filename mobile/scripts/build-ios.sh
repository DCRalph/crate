# Builds a release copy of the app, or with EXPO_TV=1 of the Apple TV app. Shared by install-ios.sh and testflight.sh, which source it from mobile/ with TEAM_ID set.

# CocoaPods dies without a UTF-8 locale.
export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

fail() { echo "error: $*" >&2; exit 1; }
[ -n "${TEAM_ID:-}" ] || fail "set TEAM_ID to your Apple developer team"

OUT="$PWD/.build"
ARCHIVE="$OUT/Crate.xcarchive"
PLATFORM=iOS
SIGNING=(CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates)
if [ "${EXPO_TV:-}" = 1 ]; then
  ARCHIVE="$OUT/CrateTV.xcarchive"
  PLATFORM=tvOS
  # Signing an archive takes a development profile, which Apple only makes for a team with an Apple TV registered.
  # So it is built unsigned, given its entitlements after (`entitle`), and signed properly as it is exported.
  SIGNING=(CODE_SIGNING_ALLOWED=NO)
fi

archive() {
  # ios/ is made again every time, so a change to app.config.ts or a new native module is never
  # left out of the build, and nothing an earlier build asked for (an entitlement) lingers.
  echo "==> Prebuilding"
  rm -rf ios
  bunx expo prebuild -p ios --no-install >/dev/null
  (cd ios && pod install >/dev/null)

  echo "==> Archiving"
  xcodebuild archive -workspace ios/Crate.xcworkspace -scheme Crate -configuration Release -destination "generic/platform=$PLATFORM" \
    -archivePath "$ARCHIVE" DEVELOPMENT_TEAM="$TEAM_ID" "${SIGNING[@]}" -quiet
  [ "$PLATFORM" != tvOS ] || entitle
}

# Signs the unsigned archive with no identity: the export takes the entitlements to sign with from there.
entitle() {
  local app="$ARCHIVE/Products/Applications/Crate.app"
  sed -e "s/\$(TeamIdentifierPrefix)/$TEAM_ID./" -e 's/$(CFBundleIdentifier)/io.wmgx.crate/' ios/Crate/Crate.entitlements > "$OUT/tv.entitlements"
  codesign --force --sign - "$app"/Frameworks/*
  codesign --force --sign - --entitlements "$OUT/tv.entitlements" "$app"
}

# export_archive <method> <export|upload>: the archive as an .ipa in $OUT/<method>, or sent to App Store Connect.
export_archive() {
  rm -rf "$OUT/$1"
  cat > "$OUT/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>$1</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>destination</key><string>$2</string>
</dict>
</plist>
PLIST
  # System paths first, so Apple's rsync is the one the export finds.
  PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH" xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$OUT/ExportOptions.plist" \
    -exportPath "$OUT/$1" -allowProvisioningUpdates -quiet
}
