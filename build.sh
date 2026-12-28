#!/bin/zsh
set -eu
cd "$(dirname "$0")"
out="${1:-./Моя доска.app}"
base="$out/Contents"
mkdir -p "$base/MacOS" "$base/Resources/web" "../cache"
cp Info.plist "$base/"
cp Board.icns "$base/Resources/"
cp web/* "$base/Resources/web/"
./swiftc-local -O main.swift -o "$base/MacOS/MyBoard"
codesign --force --sign - --identifier local.myprivateboard.mac "$out"
codesign --verify --strict "$out"
