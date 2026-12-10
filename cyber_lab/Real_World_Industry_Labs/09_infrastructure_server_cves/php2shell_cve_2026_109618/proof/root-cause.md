# Root cause — php2shell (CVE-2026-109618 / CVE-2026-109619)

Fix: php-src commit 506e87fa7dcdd306975e5b8f8265ee03527aacbf
  'Avoid state corruption via bailout'
  - Replace bailout on OOM with UnwindExit
  - Properly reset various globals that may be accessed during startup
  Fixes GHSA-w8hw-w9fx-j79w (CVE-2026-109618) + GHSA-6wmf-4rv5-p3rp (CVE-2026-109619)
  Author: Arnaud Le Blanc; co-authors: I. Tovilo, J. Zelenka, N. Dossche, N. Grekas
  402 files changed, 11058 insertions(+) — incl. new oom_rfc1867_* test battery
  (oom_rfc1867_upload_progress.phpt = blueprint of the trigger we reproduce here)

Mechanics: OOM during rfc1867 multipart parsing (form values, file bookkeeping,
upload-progress array + per-update session re-encoding) used to trigger zend_bailout
(longjmp, no cleanup) mid-handler -> dangling pointers + unreset globals -> next
request startup uses corrupted state: use-after-free (CWE-416), uninitialized
pointer (CWE-824), improper handling of exceptional conditions (CWE-755).
CVSS v4.0 9.2 (AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H).

Patched releases (Oct 21 2026): PHP 8.3.36, 8.4.27, 8.5.12.
Vulnerable in our lab: PHP 8.4 branch head @ 294f50b5 (pre-fix push), ASAN build,
memory_limit=4M (vector preconditions), session.upload_progress defaults ON.
