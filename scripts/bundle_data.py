#!/usr/bin/env python3
"""
Deterministic bundler: validates modular datasets in /data/ and compiles production data.js
preserving the global window.INTERNA_DATA runtime contract.
"""
import hashlib
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(ROOT, "data")
sys.path.insert(0, SCRIPT_DIR)

from validate_schema import DIVISION_FILES, validate_all


def compute_build_hash():
    h = hashlib.sha256()
    for rel in (
        "data.js",
        "src/core/app.js",
        "src/core/runtime.js",
        "styles.css",
        "tailwind.min.css",
    ):
        p = os.path.join(ROOT, rel)
        if os.path.exists(p):
            with open(p, "rb") as f:
                while chunk := f.read(65536):
                    h.update(chunk)
    return h.hexdigest()[:8]


def stamp_pwa_versions(build_hash):
    sw_path = os.path.join(ROOT, "sw.js")
    if os.path.exists(sw_path):
        with open(sw_path, "r", encoding="utf-8") as f:
            sw = f.read()
        sw = re.sub(
            r'const CACHE_NAME = "interna-snack-core-[^"]+";',
            f'const CACHE_NAME = "interna-snack-core-{build_hash}";',
            sw,
        )
        sw = re.sub(
            r'const RUNTIME_CACHE = "interna-snack-runtime-[^"]+";',
            f'const RUNTIME_CACHE = "interna-snack-runtime-{build_hash}";',
            sw,
        )
        sw = re.sub(
            r'"\./data\.js(?:\?v=[^"]+)?"',
            f'"./data.js?v={build_hash}"',
            sw,
        )
        sw = re.sub(
            r'"\./gate-data\.js(?:\?v=[^"]+)?"',
            f'"./gate-data.js?v={build_hash}"',
            sw,
        )
        with open(sw_path, "w", encoding="utf-8") as f:
            f.write(sw)

    for html_name in ("index.html", "gate.html"):
        html_path = os.path.join(ROOT, html_name)
        if os.path.exists(html_path):
            with open(html_path, "r", encoding="utf-8") as f:
                html = f.read()
            html = re.sub(
                r'<script src="data\.js(?:\?v=[^"]+)?"></script>',
                f'<script src="data.js?v={build_hash}"></script>',
                html,
            )
            html = re.sub(
                r'<script src="gate-data\.js(?:\?v=[^"]+)?"></script>',
                f'<script src="gate-data.js?v={build_hash}"></script>',
                html,
            )
            with open(html_path, "w", encoding="utf-8") as f:
                f.write(html)


def summarize_explanation(text, max_sentences=2, max_chars=280):
    """Return a concise 1-2 sentence explanation for rapid-fire gate feedback."""
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return ""
    sentences = re.split(r'(?<=[.!?])\s+', clean)
    picked = " ".join(sentences[:max_sentences]).strip()
    if len(picked) > max_chars:
        picked = picked[: max_chars - 1].rsplit(" ", 1)[0].rstrip(".,;:") + "…"
    return picked


def bundle():
    res = validate_all()
    if isinstance(res, list):
        print("ABORTING BUNDLE:", res)
        sys.exit(1)
    errors, total_q, total_mods = res
    if errors:
        print(f"ABORTING BUNDLE ({len(errors)} schema errors):")
        for e in errors[:20]:
            print("  -", e)
        sys.exit(1)

    with open(os.path.join(DATA_DIR, "core.json"), "r", encoding="utf-8") as f:
        core = json.load(f)

    out_data = {
        "divisions": core["divisions"],
    }

    for div_id, legacy_key in DIVISION_FILES:
        mod_path = os.path.join(DATA_DIR, "modules", f"{div_id}.json")
        with open(mod_path, "r", encoding="utf-8") as f:
            out_data[legacy_key] = json.load(f)

    out_data["labReference"] = core["labReference"]

    all_questions = []
    for div_id, _ in DIVISION_FILES:
        q_path = os.path.join(DATA_DIR, "questions", f"{div_id}.json")
        with open(q_path, "r", encoding="utf-8") as f:
            all_questions.extend(json.load(f))

    out_data["questions"] = all_questions

    out_path = os.path.join(ROOT, "data.js")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("window.INTERNA_DATA = ")
        f.write(json.dumps(out_data, ensure_ascii=False, separators=(",", ":")))
        f.write(";\n")

    gate_questions = [
        {
            "id": q.get("id"),
            "div": q.get("divisionId"),
            "v": q.get("vignette", ""),
            "l": q.get("leadIn", ""),
            "o": q.get("options", []),
            "c": q.get("correctIndex", 0),
            "e": summarize_explanation((q.get("rationale") or {}).get("correctExplanation", "")),
        }
        for q in all_questions
    ]
    gate_out_path = os.path.join(ROOT, "gate-data.js")
    with open(gate_out_path, "w", encoding="utf-8") as f:
        f.write("window.INTERNA_GATE_QUESTIONS = ")
        f.write(json.dumps(gate_questions, ensure_ascii=False, separators=(",", ":")))
        f.write(";\n")

    build_hash = compute_build_hash()
    stamp_pwa_versions(build_hash)

    print(
        f"BUNDLED OK: {len(out_data['divisions'])} divisions, "
        f"{total_mods} modules, {len(all_questions)} questions -> data.js "
        f"({os.path.getsize(out_path):,} bytes) + gate-data.js "
        f"({os.path.getsize(gate_out_path):,} bytes), hash={build_hash}"
    )


if __name__ == "__main__":
    bundle()
