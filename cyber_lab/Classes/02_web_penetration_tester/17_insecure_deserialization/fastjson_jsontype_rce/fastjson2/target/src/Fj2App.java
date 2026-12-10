import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONReader;
import com.sun.net.httpserver.HttpServer;

import java.io.*;
import java.net.*;
import java.util.*;

/**
 * Deliberately-vulnerable fastjson2 target.
 *
 * fastjson2 ignores @type by DEFAULT — that configuration is safe and is included here as a
 * control. The lab demonstrates what happens once an application opts in to
 * JSONReader.Feature.SupportAutoType (a common choice when migrating from fastjson 1.x, where
 * autoType had been enabled), while running under a classloader that resolves jar:http:
 * resource names — i.e. any Spring Boot fat jar.
 *
 * Endpoints:
 *   POST /parse?mode=default    JSON.parse(body)                                  (safe control)
 *   POST /parse?mode=autotype   JSON.parse(body, SupportAutoType)                 (the vulnerable one)
 *   POST /parse?mode=allowlist  parseObject(body, Object.class,
 *                                   autoTypeFilter("com.example."), SupportAutoType)
 *                               — looks restrictive, is NOT (see README)
 *   POST /parse?mode=seealso    parseObject(body, Request.class) with DEFAULT features —
 *                               autoType NOT enabled; the DTO merely has a @JSONType(seeAlso)
 *                               field. THIS is the real-world vector.
 *   POST /parse?mode=jackson    same, but the model carries only Jackson @JsonSubTypes
 *   GET  /marker                reports whether the remote class's static initializer ran
 *   GET  /info                  runtime/config facts
 */
public final class Fj2App {
    static final String MARKER_PROP = "FASTJSON2_LAB_MARKER";

    public static void main(String[] args) throws Exception {
        int port = Integer.getInteger("lab.port", 8080);

        // The Launcher already installed the Boot-style LaunchedURLClassLoader as this
        // thread's context classloader; fastjson2 resolves @type through it.
        ClassLoader tccl0 = Thread.currentThread().getContextClassLoader();
        final String loaderName = tccl0 == null ? "null" : tccl0.getClass().getName();

        HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", port), 0);

        server.createContext("/parse", ex -> {
            String mode = query(ex.getRequestURI().getRawQuery()).getOrDefault("mode", "autotype");
            String body = new String(readAll(ex.getRequestBody()), "UTF-8");
            System.out.println("[target] mode=" + mode + " body=" + body);
            String result;
            try {
                Object parsed;
                if ("default".equals(mode)) {
                    parsed = JSON.parse(body);
                } else if ("allowlist".equals(mode)) {
                    parsed = JSON.parseObject(body, Object.class,
                            JSONReader.autoTypeFilter("com.example."),
                            JSONReader.Feature.SupportAutoType);
                } else if ("seealso".equals(mode)) {
                    // DEFAULT features. No SupportAutoType. Type-bound parse into an ordinary
                    // request DTO whose nested field is a polymorphic base type.
                    parsed = JSON.parseObject(body, Request.class);
                } else if ("jackson".equals(mode)) {
                    // DEFAULT features, and the model carries ONLY Jackson annotations.
                    parsed = JSON.parseObject(body, JacksonRequest.class);
                } else {
                    parsed = JSON.parse(body, JSONReader.Feature.SupportAutoType);
                }
                result = "{\"ok\":true,\"mode\":\"" + mode + "\",\"resultClass\":\""
                        + (parsed == null ? "null" : parsed.getClass().getName()) + "\"}";
            } catch (Throwable t) {
                result = "{\"ok\":false,\"mode\":\"" + mode + "\",\"error\":\""
                        + t.getClass().getSimpleName() + "\",\"message\":" + jsonStr(msg(t)) + "}";
            }
            send(ex, result);
        });

        server.createContext("/marker", ex -> {
            String v = System.getProperty(MARKER_PROP);
            send(ex, "{\"markerSet\":" + (v != null) + ",\"value\":" + jsonStr(v) + "}");
        });

        // Reports what the REQUEST-HANDLING thread actually resolves with, plus the raw
        // classloader outcome for the crafted name — useful when adapting the lab.
        server.createContext("/debug", ex -> {
            String name = query(ex.getRequestURI().getRawQuery())
                    .getOrDefault("name", "jar:http:..artifact:8000.probe!.POC");
            ClassLoader tccl = Thread.currentThread().getContextClassLoader();
            StringBuilder sb = new StringBuilder("{\"handlerTccl\":")
                    .append(jsonStr(tccl == null ? "null" : tccl.getClass().getName()));
            try {
                Class<?> k = tccl == null ? null : tccl.loadClass(name);
                sb.append(",\"loadClass\":").append(jsonStr(k == null ? "null" : k.getName()));
            } catch (Throwable t) {
                sb.append(",\"loadClass\":").append(jsonStr(t.getClass().getSimpleName() + ": " + msg(t)));
            }
            send(ex, sb.append("}").toString());
        });

        server.createContext("/info", ex -> send(ex,
                "{\"fastjson2\":" + jsonStr(JSON.VERSION)
                + ",\"jvm\":" + jsonStr(System.getProperty("java.version"))
                + ",\"contextClassLoader\":" + jsonStr(loaderName)
                + ",\"handlerTccl\":" + jsonStr(String.valueOf(
                        Thread.currentThread().getContextClassLoader()))
                + ",\"safeMode.fastjson2\":" + jsonStr(System.getProperty("fastjson2.parser.safeMode"))
                + ",\"safeMode.fastjson\":" + jsonStr(System.getProperty("fastjson.parser.safeMode"))
                + "}"));

        server.setExecutor(null);
        server.start();
        System.out.println("[target] fastjson2=" + JSON.VERSION
                + " jvm=" + System.getProperty("java.version")
                + " safeMode=" + System.getProperty("fastjson2.parser.safeMode")
                + " tccl=" + loaderName + " listening :" + port);
    }

    static Map<String, String> query(String raw) {
        Map<String, String> m = new HashMap<>();
        if (raw == null) return m;
        for (String kv : raw.split("&")) {
            int i = kv.indexOf('=');
            if (i > 0) m.put(kv.substring(0, i), kv.substring(i + 1));
        }
        return m;
    }
    static String msg(Throwable t) {
        String s = String.valueOf(t.getMessage());
        return s.length() > 200 ? s.substring(0, 200) + "..." : s;
    }
    static String jsonStr(String s) {
        if (s == null) return "null";
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"")
                       .replace("\n", " ").replace("\r", " ") + "\"";
    }
    static void send(com.sun.net.httpserver.HttpExchange ex, String body) throws IOException {
        byte[] b = body.getBytes("UTF-8");
        ex.getResponseHeaders().set("Content-Type", "application/json");
        ex.sendResponseHeaders(200, b.length);
        ex.getResponseBody().write(b);
        ex.close();
    }
    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[4096]; int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n);
        return o.toByteArray();
    }
}
