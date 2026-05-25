#!/bin/bash
set -e

CFR_VERSION="0.152"
CFR_JAR="cfr-${CFR_VERSION}.jar"
CFR_URL="https://github.com/leibnitz27/cfr/releases/download/${CFR_VERSION}/${CFR_JAR}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
LIB_DIR="${PROJECT_DIR}/lib"
TARGET="${LIB_DIR}/${CFR_JAR}"

if [ -f "$TARGET" ]; then
  echo "CFR ${CFR_VERSION} already exists, skipping download."
  exit 0
fi

mkdir -p "$LIB_DIR"
echo "Downloading CFR ${CFR_VERSION}..."
curl -L -o "$TARGET" "$CFR_URL"
echo "CFR ${CFR_VERSION} downloaded to ${TARGET}"
