# A/B summary — php2shell trigger reproduction (Oct 21 2026)

Vector (both sides, identical): multipart POST with a 1MB PHP_SESSION_UPLOAD_PROGRESS
form value + one file part — the session.upload_progress handler copies the key into
its progress array on the first form-data event and re-encodes the session per update,
piercing memory_limit=4M mid-handler (same trigger class as the fix's own
tests/basic/oom_rfc1867_upload_progress.phpt).

VULNERABLE: php 8.4.28-dev @ 294f50b5 (PHP-8.4 branch head pre-fix-push), ASAN build.
  -> zend_bailout mid-handler: 'Allowed memory size of 4194304 bytes exhausted
     (tried to allocate 1052672 bytes) in Unknown on line 0' — 6/6 requests.
  State after bailout: unreset globals, dangling pointers (GHSA: CWE-416/824)
  -> next request startup runs on corrupted state.

FIXED: php 8.4.27-dev @ 506e87fa7d (fix commit), native build, same INI.
  -> UnwindExit path: same user-visible Fatal, DIFFERENT allocation pattern
     ('tried to allocate 2097152 bytes' — the clean-unwind code path),
     worker state clean, 150+ requests stable after.

Official fix tests on the patched build: 
(oom_rfc1867_upload_progress.phpt = the exact trigger blueprint, PASS).

Conclusion: trigger reproduced 1:1 on the vulnerable build; the patched build handles
the identical request through the clean path. The weaponized UAF->RCE chain is not
reproduced or shipped here — the corruption class is documented by the GHSAs and the
fix's own tests.
