#!/usr/bin/env python3
"""Central repeat check for Primi Math mock tests.

Compares every mock problem (300) against every other mock problem and
against the January contest set (30), flagging:
  - exact duplicates after normalization (lowercase, digits -> '#',
    punctuation stripped, whitespace collapsed)
  - near-duplicates: Jaccard similarity >= 0.70 on word token sets
    (catches same-skeleton problems with different numbers/names)

Usage: python3 scripts/check-mock-repeats.py
Exit 0 = no exact duplicates and no near-duplicates above threshold.
Exit 1 = duplicates found (details printed).
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "what", "how", "many",
    "much", "of", "in", "on", "at", "to", "for", "and", "or", "if", "then",
    "find", "what", "with", "by", "from", "that", "it", "its", "there",
}

def normalize(prompt):
    s = prompt.lower()
    s = re.sub(r"\d+", "#", s)
    s = re.sub(r"[^a-z# ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def tokens(prompt):
    return set(w for w in normalize(prompt).split() if w not in STOPWORDS and w != "#")

def load_all():
    problems = []  # (label, prompt)
    jan = json.loads((ROOT / "data" / "problems-2027-01.json").read_text())
    for division, block in sorted(jan["divisions"].items()):
        for p in block["problems"]:
            problems.append((f"JAN {division} #{p['problemNumber']}", p["prompt"]))
    mock_dir = ROOT / "data" / "mock-tests"
    for f in sorted(mock_dir.glob("division-[12].json")):
        data = json.loads(f.read_text())
        for t in data["tests"]:
            for p in t["problems"]:
                problems.append((
                    f"MOCK {data['division']} T{t['testNumber']} #{p['problemNumber']}",
                    p["prompt"],
                ))
    return problems

def main():
    problems = load_all()
    n = len(problems)
    print(f"Loaded {n} problems ({n - 30} mock + 30 January).")
    norms = [normalize(p) for _, p in problems]
    toksets = [tokens(p) for _, p in problems]

    exact = []
    seen = {}
    for i, norm in enumerate(norms):
        if norm in seen:
            exact.append((seen[norm], i))
        else:
            seen[norm] = i

    near = []
    total_pairs = n * (n - 1) // 2
    for i in range(n):
        for j in range(i + 1, n):
            a, b = toksets[i], toksets[j]
            if not a or not b:
                continue
            inter = len(a & b)
            union = len(a | b)
            if union and inter / union >= 0.70:
                near.append((i, j, inter / union))

    print(f"Pairwise comparisons: {total_pairs}.")
    print(f"Exact duplicates (normalized): {len(exact)}")
    for i, j in exact:
        print(f"  EXACT: {problems[i][0]}  ==  {problems[j][0]}")
        print(f"         {problems[i][1][:120]}")
    print(f"Near-duplicates (Jaccard >= 0.70): {len(near)}")
    for i, j, sim in sorted(near, key=lambda x: -x[2]):
        print(f"  NEAR {sim:.2f}: {problems[i][0]}  ~  {problems[j][0]}")
        print(f"         A: {problems[i][1][:110]}")
        print(f"         B: {problems[j][1][:110]}")

    if exact or near:
        print("RESULT: FAIL — duplicates found.")
        return 1
    print("RESULT: PASS — zero repeats.")
    return 0

if __name__ == "__main__":
    sys.exit(main())
