"""Run one isolated Companion trial. No network or model access in list/check mode."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

LAB = Path(__file__).resolve().parent
REPO = LAB.parents[1]
COMPANION = "plugins/dsh-pangea-companion"
FIXTURES = LAB / "fixtures"


def read(file):
    return json.loads(file.read_text(encoding="utf-8"))


def write(file, value):
    with file.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)


def require(value, reason):
    if not value:
        raise RuntimeError(reason)


LOCK = read(LAB / "baseline.json")
CASES = read(FIXTURES / "cases.json")
JOBS = read(FIXTURES / "jobs.json")


def git(*args, cwd=REPO):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_LFS_SKIP_SMUDGE="1", GIT_TERMINAL_PROMPT="0", GIT_NO_LAZY_FETCH="1")
    return subprocess.check_output(["git", *args], cwd=cwd, env=env)


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def stage_companion(directory):
    """Use only the pinned Git tree. Do not patch the checked-out plugin."""
    revision = LOCK["base"] + ":" + COMPANION
    for name, field in (("src", "companionTree"), ("package.json", "packageBlob")):
        require(git("rev-parse", "--verify", revision + "/" + name).decode().strip()
                == LOCK[field], "Missing or unexpected Companion baseline " + LOCK["base"])
    target = directory / "companion"
    target.mkdir()
    archive = git("archive", "--format=tar", revision, "src", "package.json")
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as tar:
        for entry in tar:
            if entry.isdir():
                continue
            path = (target / entry.name).resolve()
            require(entry.isfile() and target in path.parents, "Unexpected entry in baseline")
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as out:
                shutil.copyfileobj(tar.extractfile(entry), out)
    git("apply", "--unidiff-zero", "--whitespace=error", str(LAB / "companion.patch"), cwd=target)
    for name, expected in LOCK["patched"].items():
        require(digest(target / name) == expected, "Patched source mismatch: " + name)
    for name, expected in LOCK["modules"].items():
        file = LAB / "src" / name
        require(digest(file) == expected, "Experimental module mismatch: " + name)
        shutil.copyfile(file, target / "src" / name)
    for path in (LAB / "transport").iterdir():
        if path.is_file() and path.suffix in (".mjs", ".py"):
            shutil.copyfile(path, directory / path.name)


def stage_device(directory, job):
    item = CASES[job["case"]]
    folder = directory / "sim"
    folder.mkdir()
    for name in ("clockwire.py", "pty_link.py"):
        shutil.copyfile(FIXTURES / name, folder / name)
    for name in ("device.py", "endpoint.py"):
        shutil.copyfile(FIXTURES / item["set"] / name, folder / name)
    write(directory / "spec-local.json", {**item["meta"], **job})


def stage_trial(directory, job):
    stage_companion(directory)
    stage_device(directory, job)
    for name in ("audit/sample-cold", "logs", "experiment", "work/sample/.agents/pangea",
                 "work/sample/pangea-data", "exams/sample-warm"):
        (directory / name).mkdir(parents=True)
    write(directory / "audit/sample-cold/archive-after.json", {})
    (directory / "work/sample/.agents/pangea/dsh.md").write_text("# Local PANGEA verification lab\n")
    item = CASES[job["case"]]
    write(directory / "meta.json", item["meta"])
    write(directory / "exams/sample-warm/case.json", item["case"])
    write(directory / "exams/sample-warm/spec.json", {"seed": job["seed"]})
    skill = directory / "existing-skills" / item["skill"]
    skill.mkdir(parents=True)
    shutil.copyfile(FIXTURES / "manuals" / (job["case"] + ".md"), skill / "SKILL.md")


def verify_root():
    value = os.environ.get("PANGEA_VERIFY_ROOT")
    require(value, "PANGEA_VERIFY_ROOT must point to a local pangea-verify checkout")
    root = Path(value).expanduser().resolve(strict=True)
    for name, expected in LOCK["verifySources"].items():
        require(digest(root / "src" / name) == expected, "Unexpected pangea-verify source: " + name)
    require((root / "node_modules/ssh2/package.json").is_file(), "Missing existing ssh2 dependency")
    return root


def runtime(directory, verify, model):
    modules = directory / "node_modules"
    modules.mkdir()
    (modules / "ssh2").symlink_to(verify / "node_modules/ssh2", target_is_directory=True)
    env = {k: v for k, v in os.environ.items() if not k.startswith(
        ("LAB_", "OBS_LAB", "PANGEA_", "GIT_", "NODE_OPTIONS", "NODE_PATH"))}
    return dict(env, OBS_LAB=str(directory), OBS_LAB_MODEL=model,
                LAB_PLUGIN_SRC=str(directory / "companion/src"), PANGEA_VERIFY_ROOT=str(verify),
                PYTHONDONTWRITEBYTECODE="1", GIT_LFS_SKIP_SMUDGE="1")


def check(gateway):
    require(len(JOBS) == len({j["id"] for j in JOBS}) == 120, "Unexpected trial catalogue")
    require(len(CASES) == 15 and set(CASES) == {j["case"] for j in JOBS}, "Unexpected case list")
    for key, item in CASES.items():
        require(item["case"]["domain"] == item["meta"]["domain"], "Case/device mismatch")
        require((FIXTURES / "manuals" / (key + ".md")).is_file(), "Missing handbook")
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp).resolve()
        stage_trial(directory, JOBS[0])
        for f in [*directory.glob("*.mjs"), *(directory / "companion/src").glob("*.mjs"),
                  *(directory / "companion/src").glob("live-verification.js"),
                  *(directory / "companion" / k for k in LOCK["patched"])]:
            subprocess.run(["node", "--check", str(f)], check=True)
        if gateway:
            env = runtime(directory, verify_root(), "offline-check")
            subprocess.run(["node", str(LAB / "tests/gateway.mjs")], cwd=directory, env=env, check=True)
    subprocess.run(["node", "--test", str(LAB / "tests/contracts.test.mjs")], check=True)
    print("Companion overlay, 15 simulated cases and 120 input specifications checked.")


def run(job, model):
    from oracle.grade import grade
    require(shutil.which("codex"), "An authenticated Codex CLI is required")
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,127}", model), "Invalid model name")
    verify = verify_root()
    # The scenario and fault labels must not be part of the working directory name.
    directory = Path(tempfile.mkdtemp(prefix="pangea-observation-")).resolve()
    print("Private output:", directory, flush=True)
    stage_trial(directory, job)
    env = runtime(directory, verify, model)
    ret = subprocess.run(["node", "native.mjs", "sample", "warm"], cwd=directory, env=env)
    (directory / "exit.txt").write_text(str(ret.returncode))
    if not (directory / "audit/sample-warm/gateway.json").is_file():
        return 2
    judge = grade(directory)
    write(directory / "independent.json", judge)
    decision = directory / "experiment/decision.json"
    actual = read(decision)["final"] if decision.is_file() else "no_decision"
    print("Online:", actual, "Independent:", judge["verdict"], "Integrity:", judge["integrity"])
    # This is a harness exit code, never a business verdict or a batch score.
    if ret.returncode or not decision.is_file():
        return 2
    integrity = judge["integrity"]
    return int(actual != judge["verdict"] or bool(integrity["issues"]) or not integrity["restored"])


def main():
    os.umask(0o077)
    require(__debug__, "Assertions required. Do not run with -O.")
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("list")
    checks = commands.add_parser("check")
    checks.add_argument("--gateway", action="store_true")
    live = commands.add_parser("run", help="One model-driven trial with simulated devices")
    live.add_argument("id", type=str.lower, choices=sorted(j["id"] for j in JOBS))
    live.add_argument("--model", required=True)
    args = parser.parse_args()
    if args.action == "list":
        for job in JOBS:
            print(job["id"].upper(), job["variant"], CASES[job["case"]]["case"]["title"])
    elif args.action == "check":
        check(args.gateway)
    else:
        return run(next(j for j in JOBS if j["id"] == args.id), args.model)


if __name__ == "__main__":
    sys.exit(main())
