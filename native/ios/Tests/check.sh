#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
work="$(mktemp -d "${TMPDIR:-/tmp}/retwin-swift.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
node Tests/localization.mjs
node Tests/export.mjs "$work"
swiftc -module-cache-path "$work/modules" Retwin/FieldText.swift Retwin/Registration.swift Retwin/Guidance.swift Retwin/FloorAim.swift Retwin/Surface.swift Retwin/GridSnap.swift Retwin/RoomModel.swift Tests/main.swift -o "$work/check"
"$work/check" "$work" ../shared/generated/registration.js "$@"
node Tests/export.mjs "$work" read
