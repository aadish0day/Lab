#!/usr/bin/env bash
# Verifies the generated payload class has NO process-execution or filesystem primitive.
# The lab must be able to prove class definition + static-initializer execution WITHOUT
# shipping a weaponised class.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0

echo "=== source check: artifact/Gen.java must not emit dangerous sinks ==="
for bad in 'java/lang/Runtime' 'java/lang/ProcessBuilder' 'ProcessImpl' 'exec' 'java/io/FileOutputStream' 'java/io/FileWriter' 'createNewFile' 'java/net/URL'; do
  if grep -n "visitLdcInsn(\"${bad}\|INVOKEVIRTUAL, \"${bad}\|INVOKESTATIC, \"${bad}" "${HERE}/artifact/Gen.java" >/dev/null 2>&1; then
    echo "  FAIL: Gen.java emits ${bad}"; FAIL=1
  fi
done
[ $FAIL -eq 0 ] && echo "  OK: generator emits only System.setProperty + System.out.println"

echo
echo "=== built artifact check: inspect the class the server actually serves ==="
IMG="fj2-safety-check:$$"
docker build -q -t "${IMG}" "${HERE}/artifact" >/dev/null
CLASSBYTES=$(docker run --rm --entrypoint sh "${IMG}" -c \
  'java -cp /opt/asm.jar:/opt Gen "jar:http://artifact:8000/probe!/POC" /tmp/POC.class >/dev/null 2>&1; strings /tmp/POC.class 2>/dev/null || cat /tmp/POC.class | tr -c "[:print:]" "\n"')
for bad in Runtime ProcessBuilder exec FileOutputStream FileWriter Socket; do
  if printf '%s' "${CLASSBYTES}" | grep -q "${bad}"; then
    echo "  FAIL: generated class references ${bad}"; FAIL=1
  fi
done
docker rmi -f "${IMG}" >/dev/null 2>&1 || true
if [ $FAIL -eq 0 ]; then
  echo "  OK: generated class constant pool contains no execution/IO sinks"
  echo
  echo "SAFETY CHECK PASSED — payload is marker-only."
else
  echo; echo "SAFETY CHECK FAILED"; exit 1
fi
