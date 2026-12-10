# Artifact server: builds the marker-only class and serves it as a remote jar.
FROM eclipse-temurin:8-jdk
WORKDIR /opt
ADD https://repo1.maven.org/maven2/org/ow2/asm/asm/9.6/asm-9.6.jar /opt/asm.jar
COPY Gen.java ArtifactServer.java /opt/
RUN javac -XDignore.symbol.file -cp /opt/asm.jar -d /opt /opt/Gen.java /opt/ArtifactServer.java
COPY entrypoint.sh /opt/entrypoint.sh
RUN chmod +x /opt/entrypoint.sh && mkdir -p /www /build && chown -R 65532:65532 /www /build /opt
EXPOSE 8000
ENTRYPOINT ["/opt/entrypoint.sh"]
