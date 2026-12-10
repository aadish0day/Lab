import com.alibaba.fastjson2.annotation.JSONType;

/** Ordinary polymorphic base. Declaring subtypes is all it takes: fastjson2 builds an
 *  ObjectReaderSeeAlso for this type, and that reader hardcodes SupportAutoType. */
@JSONType(seeAlso = {Dog.class})
public abstract class Animal {
    public String name;
    public String getName() { return name; }
    public void setName(String v) { name = v; }
}
