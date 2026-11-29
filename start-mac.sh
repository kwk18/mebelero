#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v dotnet >/dev/null; then
    echo "Install the .NET 10 SDK for your Mac, then reopen Terminal." >&2
    exit 1
fi
dotnet build portable/Mebelero.csproj -c Release --nologo
exec dotnet portable/bin/Release/net10.0/Mebelero.dll "$PWD" "${1:-8080}"
