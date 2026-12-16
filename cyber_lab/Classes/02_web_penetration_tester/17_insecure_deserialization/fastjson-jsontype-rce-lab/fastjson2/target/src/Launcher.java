import org.springframework.boot.loader.LaunchedURLClassLoader;
import java.io.File;
import java.net.URL;

/**
 * Mimics how a Spring Boot executable jar starts.
 *
 * This matters for fidelity: in a real fat jar the application classes AND the nested
 * libraries are all loaded by one LaunchedURLClassLoader, so every type has a single
 * runtime identity. Running the app from the system classpath while creating a second
 * loader would produce duplicate Class objects for the same name and make fastjson2's
 * assignability check fail for reasons that have nothing to do with the vulnerability.
 */
public final class Launcher {
    public static void main(String[] args) throws Exception {
        org.springframework.boot.loader.jar.JarFile.registerUrlProtocolHandler();
        URL[] urls = {
            new URL("jar:" + new File("/app/lib/fastjson2.jar").toURI().toURL() + "!/"),
            new URL("jar:" + new File("/app/lib/jackson-annotations.jar").toURI().toURL() + "!/"),
            new File("/app/classes/").toURI().toURL()
        };
        ClassLoader fat = new LaunchedURLClassLoader(urls, ClassLoader.getSystemClassLoader().getParent());
        Thread.currentThread().setContextClassLoader(fat);
        Class<?> app = Class.forName("Fj2App", true, fat);
        app.getMethod("main", String[].class).invoke(null, (Object) args);
    }
}
