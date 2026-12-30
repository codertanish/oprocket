#!/usr/bin/env bash
# Fetch OpenRocket release-24.12, build its core, then build the OPRocket engine fat jar.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d vendor/openrocket ]; then
  git clone --depth 1 --branch release-24.12 https://github.com/openrocket/openrocket.git vendor/openrocket
fi
(cd vendor/openrocket && ./gradlew :core:jar -x test --console=plain)
(cd engine && ./gradlew shadowJar --console=plain)
echo "Engine: engine/build/libs/oprocket-engine.jar"
