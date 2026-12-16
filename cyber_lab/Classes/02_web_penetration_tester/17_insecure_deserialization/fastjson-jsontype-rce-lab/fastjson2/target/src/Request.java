/** A realistic outer request DTO — the polymorphic type is only a nested field. */
public class Request {
    public Animal pet;
    public Animal getPet() { return pet; }
    public void setPet(Animal v) { pet = v; }
}
