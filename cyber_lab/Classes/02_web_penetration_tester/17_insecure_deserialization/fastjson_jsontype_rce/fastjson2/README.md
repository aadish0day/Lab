# fastjson2 autoType lab — remote class loading with autoType disabled

A marker-only reproduction showing that **fastjson2 in its default configuration** can be made
to fetch, define and initialise a **remote** class named by an attacker-controlled `@type`,
through a type-bound `JSON.parseObject(body, Dto.class)` call.

This is *not* the fastjson 1.x `@JSONType` resource probe (CVE-2026-16723). That mechanism is
genuinely absent from fastjson2 — there is no `getResourceAsStream` on the attacker string, no
ASM sniff of unloaded bytes, and no annotation-as-trust short-circuit. What remains is a
different route to the same terminal primitive: the raw `@type` string reaching
`ClassLoader.loadClass()`.

## What actually opens the door

fastjson2 ignores `@type` by default. But when the parse path involves a **polymorphic type**,
fastjson2 builds an `ObjectReaderSeeAlso`, and that reader's constructor hardcodes
`JSONReader.Feature.SupportAutoType`:

```
ObjectReaderSeeAlso.java:31        constructor sets SupportAutoType.mask
ObjectReaderAdapter.java:224       getFeatures() returns it
ObjectReaderSeeAlso.java:246-247   gate (features | getFeatures() | ctx) & SupportAutoType -> always true
ObjectReaderSeeAlso.java:277-281   a seeAlso-map MISS falls through to full autoType resolution
ObjectReaderProvider.java:893      clazz = loadClass(typeName)      <-- raw attacker string
ObjectReaderProvider.java:896      ClassLoader/DataSource/RowSet block   (AFTER the load)
ObjectReaderProvider.java:900      expectClass.isAssignableFrom(clazz)   (AFTER the load)
TypeUtils.java:3007               contextClassLoader.loadClass(className)  — no scheme filter
```

The load happens **before** both security checks. Rejecting the type afterwards does not
un-fetch the jar. Under a Spring Boot fat jar the context classloader is a
`LaunchedURLClassLoader`, which resolves `jar:http:` names — so the class comes off the network.

**The application never enables autoType.** The triggers are ordinary modelling annotations:

| trigger | note |
|---|---|
| `@JSONType(seeAlso = {...})` | fastjson2's own polymorphism |
| **Jackson `@JsonSubTypes`** | honoured because `useJacksonAnnotation` **defaults to true** — a model carrying *only* Jackson annotations qualifies |
| `@JsonTypeInfo(property = ...)` | sets the type key and the feature mask |
| `sealed` class + `@JSONType` | JDK 17+ |

Attacker-supplied code runs when the remote class is **assignable to the declared base** — the
attacker authors that jar, so extending the app's base type is trivial once its name is known.
If it is not assignable, the fetch and `defineClass` still occur: SSRF plus remote class
definition, minus execution.

## Vendor status (checked 2026-07-27 — re-check before relying on it)

Disclosed by **Chaitin (长亭)** around **2026-07-25**, referenced from issue
[#7702](https://github.com/alibaba/fastjson2/issues/7702) — which was opened by a *user*
(`sevck`) asking when a fixed release will ship, not by a maintainer. Treat that issue as a
tracking thread, not as a vendor statement.

The maintainer (`wenshao`) has authored hardening PRs that target exactly this technique:

| PR | date | status | change |
|---|---|---|---|
| [#7695](https://github.com/alibaba/fastjson2/pull/7695) | 2026-07-25 | **closed, not merged** | *"strengthen autoType type name validation and whitelist verification"* |
| [#7703](https://github.com/alibaba/fastjson2/pull/7703) | 2026-07-27 | **open** | same title, supersedes #7695 |

Both reject type names containing `:` or `!` inside `ObjectReaderProvider.checkAutoType()`,
`ContextAutoTypeBeforeHandler.apply()` and `TypeUtils.loadClass()`, verify whitelist prefixes by
text after the hash match, and apply the `ClassLoader`/`DataSource`/`RowSet` blacklist in the
non-`SupportAutoType` path too. Rejecting `:` and `!` is what breaks the `jar:http:..` payload.

**No released version contains the fix.** The latest release, **2.0.62 (2026-05-05)**, predates
both PRs, and #7703 is still open. A reviewer on #7703 also notes the new
`ClassLoader`/`DataSource` guard lands only in the `!autoTypeSupport` whitelist branch, leaving
the `autoTypeSupport` whitelist branch unguarded.

Mitigation in the meantime: `-Dfastjson2.parser.safeMode=true`.

## Safety

The payload class is **marker-only**: its static initializer sets one JVM property and prints
one fixed token. It contains no `Runtime`, `ProcessBuilder`, file write, or socket.
`scripts/static-safety-check.sh` inspects both the generator source and the *built* class's
constant pool and fails if any execution or IO sink appears. Both services run unprivileged,
read-only, with all capabilities dropped, on an `internal:` Docker network that publishes no
ports; requests are driven from inside that network.

## Run

```sh
./scripts/static-safety-check.sh   # prove the payload cannot execute commands
./scripts/run-positive.sh          # DEFAULT config -> remote class defined + initialised
./scripts/run-controls.sh          # the five bounding controls
```

or from the repository root: `make fj2-safety`, `make fj2-positive`, `make fj2-controls`.

Evidence (responses, marker state, artifact-server log) is written under `evidence/`.

## Results on fastjson2 2.0.62 (latest release) and 2.0.57, JDK 8

Both versions behave identically; 2.0.62 is the default the lab builds. `JSON.VERSION` reports
`2.0.61` in 2.0.62 — fastjson2's internal version constant lags the release number, so check the
jar, not that string.

| case | outbound fetch | marker (code ran) |
|---|---|---|
| **`parseObject(body, Request.class)`, default config** | **yes** | 🔴 **yes** |
| Jackson-only model (`@JsonSubTypes`), default config | yes | 🔴 **yes** |
| `autoTypeFilter("com.example.")` allowlist | yes | 🔴 **yes** — see below |
| plain `JSON.parse` (no polymorphic type) | no | no |
| **`-Dfastjson2.parser.safeMode=true`** | **no** | **no** |
| JDK 17 | yes (SSRF) | no — `ClassFormatError: Illegal class name` |
| legitimate subtype (`{"@type":"Dog"}`) | no | no — the app still works normally |

### The allowlist is not an allowlist

`JSONReader.autoTypeFilter("com.example.")` reads as *"only `com.example.*` may be
deserialised"*. It is not a restriction. `ObjectReaderProvider.checkAutoType` calls the handler
and **only short-circuits on a match**:

```java
if (autoTypeBeforeHandler != null) {
    Class<?> resolvedClass = autoTypeBeforeHandler.apply(typeName, expectClass, features);
    if (resolvedClass != null) { afterAutoType(typeName, resolvedClass); return resolvedClass; }
}
// falls THROUGH when the handler returns null
if (SAFE_MODE) { return null; }
```

A non-matching name returns `null` and proceeds to normal autoType resolution. It is an
*allow-more* hook, not an *allow-only* filter. Control 5 demonstrates the consequence.

## Mitigation

1. **`-Dfastjson2.parser.safeMode=true`** — the only setting that stopped it here (0 fetches).
   Note it disables all `@type` handling, so genuinely polymorphic parsing breaks.
2. Restrict outbound HTTP from application runtimes — removes the remote-fetch half.
3. JDK 9+ downgrades this to SSRF (the crafted binary name is rejected at `defineClass`).
4. Do not rely on `autoTypeFilter` as a boundary.
5. Track issue #7702 / PR #7703 for the real fix.
