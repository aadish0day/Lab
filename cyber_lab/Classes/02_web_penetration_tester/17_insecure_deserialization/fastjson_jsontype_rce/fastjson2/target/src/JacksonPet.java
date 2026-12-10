import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

/** NO fastjson annotations at all — only Jackson. fastjson2 still honours these because
 *  JSONFactory's useJacksonAnnotation defaults to true, so a model migrated from Jackson
 *  qualifies unchanged. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "@type")
@JsonSubTypes({@JsonSubTypes.Type(value = JacksonCat.class, name = "cat")})
public abstract class JacksonPet {
    public String name;
    public String getName() { return name; }
    public void setName(String v) { name = v; }
}
