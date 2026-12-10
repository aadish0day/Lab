# Technical boundary

## Validation label

**Lab-assisted, deterministic RCE proof.** The complete application route and
patched differential are reproduced, but two normal exploit mitigations are
deliberately relaxed for the ImageMagick child.

## Source-to-sink route

```text
authenticated POST /uploads.json
  -> Discourse UploadCreator#convert_heif!
  -> ImageMagick magick HEIF delegate
  -> libheif 1.23.1 nested auxiliary-image decode
  -> duplicate 16-bit Alpha scaling corruption
  -> deterministic jemalloc object reuse
  -> file-controlled libjpeg callback
  -> fixed-address stack pivot and marker-only ROP chain
  -> /usr/bin/id > /tmp/cve-2026-84383-rce-marker
```

The marker is created by the converter process as uid 1000 (`discourse`). The
HTTP request and callback path are real; the address stability is supplied by
the lab wrapper.

## Why the wrapper exists

The ordinary vulnerable application uses PIE, kernel ASLR, seccomp, and glibc
allocation. In that configuration, the same input reaches corruption but
aborts with:

```text
double free or corruption (!prev)
```

It does not create the marker. The deterministic image changes only the
converter launch:

```text
LD_PRELOAD=/usr/lib/libjemalloc.so.1
setarch x86_64 -R /usr/local/bin/magick.real ...
```

The Compose override grants `seccomp=unconfined` solely because Docker's
default seccomp profile blocks the `personality(ADDR_NO_RANDOMIZE)` operation
used by `setarch -R`. No host port is exposed and no container is privileged.

## Controlled call chain

The crafted graph causes a freed `0x4000` ComponentDescription allocation to be
reused by a libjpeg pool. File-controlled XMP bytes then replace a callback in
that object. At the indirect call, `RAX` points to the marker object. The exact
validated x265 mapping contains `mov rsp,rax ; ret`, which pivots to the
file-supplied marker-only ROP stack.

Critical runtime identities:

| Object | SHA-256 |
| --- | --- |
| `/usr/local/bin/magick` before wrapping | `4e0d474fa9f0e86e50920fbdb16c384c9fefabd8a27fb4f7fc7de43bf2058d28` |
| `/usr/lib/x86_64-linux-gnu/libx265.so.199` | `40d78df44817cd89c2ebd891eda7810b8d4bce99f1e7e5c6813ff89884b57235` |
| `/usr/lib/libjemalloc.so.1` | `853fc6c3244be4287adf69bfde6b37de18d821f073859b24f20ef1dca533efdf` |

The Docker build fails if those objects do not match.

## Claim matrix

| Claim | Result |
| --- | --- |
| Vulnerability reachable through authenticated Discourse upload | Proven |
| Live callback controlled by file bytes in selected jemalloc layout | Proven |
| File-supplied stack executes the fixed marker command | Proven twice |
| Exact input blocked by libheif 1.23.2 | Proven |
| Benign HEIF conversion preserved by 1.23.2 | Proven |
| Current fixture bypasses ASLR in an ordinary deployment | Not proven |
| Container escape, root access, or host compromise | Not attempted or claimed |

## Why the controls matter

The patched test changes libheif 1.23.1 to 1.23.2 while retaining the same
Discourse, ImageMagick, wrapper, allocator, fixture, API route, and oracle. Its
HTTP 422/no-marker result ties execution to the vulnerable library behavior.
The benign file's HTTP 200/JPEG result shows that the patched service and route
remain functional rather than merely failing closed for every upload.
