"""Refresh the embedded editors. Normal Margin Ant builds use the checked-in
artifacts and never invoke this script. Requires Python 3.11+, Git, Rust with
wasm32-unknown-unknown, and wasm-bindgen-cli 0.2.129.
"""
from pathlib import Path
import argparse
import hashlib
import os
import subprocess
import sys
import urllib.request

HERE = Path(__file__).resolve().parent
DEST = HERE.parents[1] / "public" / "documents"
APPS = {"pdfcraft": ("ce2f29043f486ce0cfd6e1a71e189670b100c9a8", "pdf"),
        "wordcraft": ("d18d9a376b9cac67905a27723d1aa07edbe02f49","writer")}
MODELS = {"text-detection.onnx": "a917b23dbd9524b465df7e922641b3ff2981623df4ded5a0234004ef2fee7cfe",
          "text-recognition.onnx": "86c145c2edb96c8caed5b1ebb8f44d706408922211451c309c625157dd6061c5"}

def git(repo, *args):
    subprocess.run(["git", "-C", repo, "-c", "core.longpaths=true", *args], check=True)

def prepare(repo, rev):
    repo.mkdir(parents=True, exist_ok=False)
    git(repo, "init")
    git(repo, "fetch", "--depth=1", "https://github.com/storytold/" + repo.name + ".git", rev)
    git(repo, "checkout", "--detach", rev)
    git(repo, "apply", "--ignore-space-change", HERE / (repo.name + ".patch"))

def compile_crates(repo, jobs):
    for package in [repo.name+"-web"] + (["pdfcraft-ocr-worker"] if repo.name=="pdfcraft" else []):
        subprocess.run(["cargo", "build", "--locked", "--release", "--target", "wasm32-unknown-unknown",
                        "-p", package, "-j", jobs], cwd=repo, check=True, env=dict(os.environ,
                        CARGO_PROFILE_RELEASE_LTO="off", CARGO_PROFILE_RELEASE_CODEGEN_UNITS="16",
                        CARGO_PROFILE_RELEASE_OPT_LEVEL="s", CARGO_PROFILE_RELEASE_DEBUG="0",
                        CARGO_NET_GIT_FETCH_WITH_CLI="true"))

def neutral_labels(data, folder):
    """Adjust pinned UI messages and export defaults in linked dependencies.

    Only exact, equal-sized UTF-8 literals in the compiled asset are changed.
    Keep annotations, protocol identifiers, license texts and import keys intact.
    No processing of the user's document bytes takes place here.
    """
    if folder == "writer":
        latex = b"% Written by WordCraft (https://getartcraft.com/apps/wordcraft)."
        labels = [
            (b'generator" content="WordCraft"', b'generator" content="MarginAnt"'),
            (b'<meta:generator>WordCraft</meta:generator>', b'<meta:generator>MarginAnt</meta:generator>'),
            (b"WordCraft Nightly", b"Margin Ant Writer"),
            (b"WordCraft User", b"Document Owner"),
            (b"WordCraftNormalParts", b"MarginAntNormalParts"),
            (b"HandbookWordCraftTitle", b"HandbookMarginAntTitle"),
            (b"WordCraft Arrow", b"MarginAnt Arrow"),
            (b"https://getartcraft.com/", b"https://www.example.org/"),
            (latex, b"% Written by Margin Ant Writer.".ljust(len(latex))),
        ]
        labels.extend((b"WordCraft "+s, b"MarginAnt "+s) for s in (
            b"doesn't", b"copies (", b"reads", b"can't", b"then downloads", b"replaced",
            b"the default", b"hands Zotero", b"(File", b"links to the page"))
        labels.append((b"add it to WordCraft", b"add it to MarginAnt"))
    else:
        labels = [(b"Join the ArtCraft Discord", b"View application guidance")]
        labels.extend((b"PdfCraft "+s, b"this app "+s) for s in (
            b"draws", b"reads", b"could", b"to use", b"shows", b"added", b"to read",
            b"does not", b"cannot", b"can", b"and can't", b"crop"))
        labels.extend((b"PdfCraft "+s, b"This app "+s) for s in (b"makes", b"can't"))
        labels.extend([(b"reinstall PdfCraft", b"reinstall this app"),
                       (b"PdfCraft's ", b"this app's ")])
    for src, dst in sorted(labels, key=lambda pair: -len(pair[0])):
        if len(src) != len(dst) or src not in data:
            raise ValueError(f"Review bundled label {src!r} for {folder}")
        data = data.replace(src, dst)
    return data


def package(repo, folder, bindgen, worker=False):
    out = DEST / folder
    out.mkdir(parents=True, exist_ok=True)
    base = "recognition" if worker else "engine"
    wasm = repo / "target/wasm32-unknown-unknown/release" / (("pdfcraft-ocr-worker" if worker else repo.name + "-web") + ".wasm")
    subprocess.run([bindgen, "--target", "web", "--out-name", base, "--out-dir", out, "--no-typescript",
                    "--remove-name-section", "--remove-producers-section", wasm], check=True)
    payload = out / (base + "_bg.wasm")
    data = payload.read_bytes()
    if not worker:
        data = neutral_labels(data, folder)
        payload.write_bytes(data)
    print(payload.name, len(data), hashlib.sha256(data).hexdigest(), flush=True)

def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("work", type=Path, help="path to a new build directory outside the application")
    args.add_argument("--bindgen",default="wasm-bindgen")
    args.add_argument("--jobs",default="4")
    a = args.parse_args()
    if subprocess.check_output([a.bindgen,"--version"], text=True).strip()!="wasm-bindgen 0.2.129":
        raise ValueError("Install wasm-bindgen 0.2.129 to match Cargo.lock")
    work = a.work.resolve()
    for name,(rev,folder) in APPS.items():
        repo=work/name
        prepare(repo,rev)
        compile_crates(repo,a.jobs)
        package(repo,folder,a.bindgen)
        if name=="pdfcraft":
            package(repo,folder,a.bindgen,True)
    for model,sha in MODELS.items():
        path=DEST/"pdf/models"/model
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest()==sha:
            continue
        with urllib.request.urlopen("https://ocrs-models.s3-accelerate.amazonaws.com/"+model, timeout=120) as response:
            data=response.read(64*1024*1024)
        if hashlib.sha256(data).hexdigest()!=sha:
            raise ValueError("Unexpected data for "+model)
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(data)
    subprocess.run([sys.executable, HERE/"notices.py",work/"pdfcraft",work/"wordcraft",DEST/"notices.txt"],check=True)

if __name__ == "__main__":
    main()

