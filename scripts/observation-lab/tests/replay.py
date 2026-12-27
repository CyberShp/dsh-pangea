"""Check the published lab against a separately retained, immutable evidence bundle."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from run import CASES, FIXTURES, JOBS, LAB, read, require
from oracle.grade import grade

BUNDLE = "5d28ec6a88c65a402854e4676ec4291578877763c1ded61d39b690e38584c667"


def replay(archive, work):
    # Read data only. Always execute the checkers from this checkout.
    groups = sorted({v["set"] for v in CASES.values()})
    for member in archive.namelist():
        parts = Path(member).parts
        if not parts or ".." in parts or parts[0] not in groups:
            continue
        if parts[1] != "runs" and parts[1:] != ("manifest.json",):
            continue
        file = work / member
        if file.suffix not in (".json", ".jsonl", ".md") and file.name not in (
                "shutdown", "clock-origin", "exit.txt"):
            continue
        file.parent.mkdir(parents=True, exist_ok=True)
        with file.open("xb") as out:
            out.write(archive.read(member))
    (work / "results").mkdir()
    (work / "results/chain-errors.json").write_bytes(archive.read("results/chain-errors.json"))
    original = {v["id"]: v for v in json.loads(archive.read("results/recomputed.json"))
                if v["phase"] in groups}
    catalogue = {v["id"]: v for v in JOBS}
    assert len(original) == 120 and catalogue.keys() == original.keys()
    for group in groups:
        for job in read(work / group / "manifest.json")["trials"]:
            key = job["id"]
            assert job == catalogue[key]
            case = CASES[job["case"]]
            assert case["set"] == group
            trial = work / group / "runs" / key
            assert read(trial / "meta.json") == case["meta"]
            assert json.loads(archive.read(group + "/cases/" + job["case"] + "/case.json")) == case["case"]
            manual = trial / "existing-skills" / case["skill"] / "SKILL.md"
            assert manual.read_bytes() == (FIXTURES / "manuals" / (job["case"] + ".md")).read_bytes()
            expected = json.loads(archive.read(group + "/results/" + key + "/judge.json"))
            assert json.loads(json.dumps(grade(trial))) == expected, key
    subprocess.run(["node", str(LAB / "tests/replay.mjs"), *groups], cwd=work, check=True)
    results = read(work / "results/recomputed.json")
    assert len(results) == 120 and {r["id"]: r for r in results} == original
    print("All 120 archived outcomes reproduced, including non-execution and interruptions.")


if __name__ == "__main__":
    os.umask(0o077)
    require(__debug__ and len(sys.argv) == 2, "Use python3 -B tests/replay.py <evidence.zip>")
    with Path(sys.argv[1]).open("rb") as file:
        data = file.read(32 * 1024 * 1024)
        require(not file.read(1) and hashlib.sha256(data).hexdigest() == BUNDLE, "Evidence bundle mismatch")
    with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(io.BytesIO(data)) as source:
        replay(source, Path(temp))
