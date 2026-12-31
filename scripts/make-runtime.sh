#!/usr/bin/env bash
# Build a minimal Java runtime (jlink) for the OPRocket engine sidecar.
# Usage: scripts/make-runtime.sh [output-dir]      (default: app/build/runtime)
# Needs a JDK 17+ (JAVA_HOME or `jlink` on PATH). Verifies the engine boots on the result.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-app/build/runtime}"
JAR="engine/build/libs/oprocket-engine.jar"
MODULES="java.base,java.desktop,java.sql,java.prefs,java.logging,java.xml,jdk.unsupported,jdk.zipfs,jdk.crypto.ec,java.naming,java.management,jdk.xml.dom,java.scripting"

JLINK="jlink"
if [ -n "${JAVA_HOME:-}" ] && { [ -x "$JAVA_HOME/bin/jlink" ] || [ -x "$JAVA_HOME/bin/jlink.exe" ]; }; then JLINK="$JAVA_HOME/bin/jlink"; fi
if ! command -v "$JLINK" >/dev/null 2>&1; then
  for d in "/c/Program Files/Java"/jdk* "/c/Program Files/Eclipse Adoptium"/jdk* /usr/lib/jvm/* /Library/Java/JavaVirtualMachines/*/Contents/Home; do
    for b in "$d/bin/jlink" "$d/bin/jlink.exe"; do [ -x "$b" ] && JLINK="$b"; done
  done
fi
command -v "$JLINK" >/dev/null 2>&1 || { echo "jlink not found – install a JDK 17+ or set JAVA_HOME" >&2; exit 1; }
[ -f "$JAR" ] || { echo "$JAR missing – run scripts/build-engine.sh first" >&2; exit 1; }

rm -rf "$OUT"
"$JLINK" --add-modules "$MODULES" --strip-debug --no-header-files --no-man-pages --compress zip-6 --output "$OUT"

JAVA="$OUT/bin/java"; [ -x "$JAVA" ] || JAVA="$OUT/bin/java.exe"
echo "Runtime: $(du -sh "$OUT" | cut -f1) at $OUT"
"$JAVA" --list-modules | tr '\n' ' '; echo
# Smoke test: the engine must answer engine.info on the trimmed runtime.
RESP=$(printf '{"id":1,"method":"engine.info"}\n' | timeout 60 "$JAVA" -jar "$JAR" 2>/dev/null | head -n 1 || true)
case "$RESP" in *'"result"'*) echo "engine.info OK on jlinked runtime: ${RESP:0:160}";; *) echo "engine did not answer on the jlinked runtime (got: ${RESP:-nothing})" >&2; exit 1;; esac
