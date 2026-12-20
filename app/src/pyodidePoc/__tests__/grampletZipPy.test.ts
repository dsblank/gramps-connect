import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { USE_GRAMPLET_ZIP_PY } from "../grampletZipPy";

const hasPython = spawnSync("python3", ["--version"]).status === 0;

// Runs the worker's own _use_gramplet_zip() in a real Python, with a zip
// laid out like Descendants Timeline's: a package whose layout/ folder has
// no __init__.py (a namespace package).
describe.skipIf(!hasPython)("_use_gramplet_zip", () => {
  it("re-imports a Gramplet's namespace package after another Gramplet ran (#254)", () => {
    const dir = mkdtempSync(join(tmpdir(), "gramplet-zip-"));
    try {
      const script = `${USE_GRAMPLET_ZIP_PY}
import os, sys, zipfile
prefix = ${JSON.stringify(dir + "/")}
z = os.path.join(prefix, "dt.zip")
with zipfile.ZipFile(z, "w") as zf:
    zf.writestr("pkg/", "")
    zf.writestr("pkg/__init__.py", "")
    zf.writestr("pkg/layout/", "")
    zf.writestr("pkg/layout/mod.py", "X = 1")
    zf.writestr("gramplet.py", "")
_use_gramplet_zip(z, prefix)
import pkg.layout.mod
_use_gramplet_zip("", prefix)  # another Gramplet runs
left = [n for n in sys.modules if n.split(".")[0] == "pkg"]
assert not left, left
_use_gramplet_zip(z, prefix)
import pkg.layout.mod
print(pkg.layout.mod.X)
`;
      const file = join(dir, "run.py");
      writeFileSync(file, script);
      expect(execFileSync("python3", ["-I", file], { encoding: "utf-8" }).trim()).toBe("1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
