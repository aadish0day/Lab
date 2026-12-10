# Expected evidence

The verifier is successful only when all of these gates pass in one run.

| Gate | Expected result |
| --- | --- |
| Vulnerable upload 1 | HTTP 200 and a newly created uid-1000 marker |
| Vulnerable upload 2 | HTTP 200 and a newly created uid-1000 marker |
| Patched exploit control | HTTP 422 and marker absent |
| Patched benign control | HTTP 200, response extension `jpeg`, marker absent |
| Cleanup | temporary API key, marker, responses, containers, and volumes removed |

A representative positive marker is:

```text
uid=1000(discourse) gid=33(www-data) groups=33(www-data)
```

The exact group list may vary with the pinned runtime's launch context. The
uid, fresh-marker lifecycle, patched differential, and benign control are the
required oracles.

If the vulnerable upload returns HTTP 200 but no fresh marker exists, the RCE
gate has failed. A status code, crash, or corrupted output is not a substitute
for the marker.
