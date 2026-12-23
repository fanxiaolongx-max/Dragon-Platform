#!/bin/bash
# PM2 入口：源码有更新时先编译，再运行。
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
if [ ! -x build/dragon-nightwatch ] || [ main.swift -nt build/dragon-nightwatch ]; then
  swiftc -O main.swift -o build/dragon-nightwatch.new
  mv build/dragon-nightwatch.new build/dragon-nightwatch
fi
[ "${1:-}" = "--build-only" ] && exit 0
exec build/dragon-nightwatch "$@"
