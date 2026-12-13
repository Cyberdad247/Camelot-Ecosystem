"""Manual smoke probe; run only inside a pre-authorized isolated R3 chamber."""
import pathlib
import subprocess
import sys
import tempfile

PIN = "96945ef2141eaf51dff9d74c45c1925ec42d7cb3"
PROBE = r'''
#include "s_string.h"
#include <stdio.h>
int main(void) {
    auto_s_string_c(path, 255, "alpha/beta");
    ssize_t slash = s_strrchr(path, -1, '/');
    if (slash != 5) return 1;
    s_truncate(path, slash);
    puts(s_constcstr(path));
    return 0;
}
'''

def run(args, **kwargs):
    return subprocess.run(args, check=True, timeout=30, **kwargs)

def main():
    if len(sys.argv) != 2:
        raise SystemExit("usage: evaluate.py PINNED_CHECKOUT")
    root = pathlib.Path(sys.argv[1]).resolve(strict=True)
    def git(*args):
        return run(["git", "-C", str(root), *args],
                   capture_output=True, text=True).stdout.strip()
    if git("rev-parse", "HEAD") != PIN or git("status", "--porcelain", "--untracked-files=all"):
        raise SystemExit("Expected clean pinned checkout")
    source = root / "Source"
    with tempfile.TemporaryDirectory() as tmp:
        probe = pathlib.Path(tmp) / "probe.c"
        binary = pathlib.Path(tmp) / "probe"
        probe.write_text(PROBE, encoding="utf-8")
        run(["cc", "-std=gnu11", "-O1", "-g",
             "-fsanitize=address,undefined", "-fno-sanitize-recover=all",
             "-I", str(source), str(probe), str(source / "s_string.c"),
             str(source / "vspsscanf_musl.c"), "-o", str(binary)])
        result = run([str(binary)], capture_output=True, text=True)
        if result.stdout != "alpha\n":
            raise SystemExit("Unexpected probe output")
    print("Smoke probe passed; evaluation only, not production clearance.")

if __name__ == "__main__":
    main()
