# fastjson2 target. BASE_IMAGE selects the JDK so the JDK 8 (RCE) vs JDK 9+ (SSRF-only)
# difference can be demonstrated from the same source.
ARG BASE_IMAGE=eclipse-temurin:8-jdk
FROM ${BASE_IMAGE}
ARG FASTJSON2_VERSION=2.0.62
WORKDIR /app
ADD https://repo1.maven.org/maven2/com/alibaba/fastjson2/fastjson2/${FASTJSON2_VERSION}/fastjson2-${FASTJSON2_VERSION}.jar /app/lib/fastjson2.jar
ADD https://repo1.maven.org/maven2/org/springframework/boot/spring-boot-loader/2.7.18/spring-boot-loader-2.7.18.jar /app/lib/spring-boot-loader.jar
ADD https://repo1.maven.org/maven2/com/fasterxml/jackson/core/jackson-annotations/2.15.3/jackson-annotations-2.15.3.jar /app/lib/jackson-annotations.jar
COPY src/ /app/src/
RUN mkdir -p /app/classes /app/boot \
 && javac -XDignore.symbol.file -cp "/app/lib/fastjson2.jar:/app/lib/jackson-annotations.jar" -d /app/classes \
      /app/src/Fj2App.java /app/src/Animal.java /app/src/Dog.java /app/src/Request.java \
      /app/src/JacksonPet.java /app/src/JacksonCat.java /app/src/JacksonRequest.java \
 && javac -XDignore.symbol.file -cp "/app/lib/spring-boot-loader.jar" -d /app/boot /app/src/Launcher.java \
 && chown -R 65532:65532 /app
EXPOSE 8080
# Only the launcher + Boot loader are on the system classpath; application classes and
# libraries are reachable ONLY through the LaunchedURLClassLoader, exactly like a fat jar.
CMD ["sh","-c","java -cp /app/boot:/app/lib/spring-boot-loader.jar -Dlab.port=8080 Launcher"]
