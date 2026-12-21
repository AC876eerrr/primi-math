#!/usr/bin/env python3
"""Build interactive drill data for Primi Math from the drill TeX/PDF sources.

Reads the 8 drill packs in files/drill-v3/*.tex (50 problems each) and the
free Challenge Sampler in hidden_files/free-drill-2026-12-20 (40 problems),
and writes:

  data/drill-packs.json     packs -> problems {n, difficulty, level, subject,
                            prompt, hint, answer, answerText, solution,
                            hasDiagram}. Prompt/hint/solution keep $...$
                            LaTeX for KaTeX; currency stays escaped as \\$
                            (the convention public/app.js already handles).
                            Solutions are clean paragraphs: a "Key idea:"
                            paragraph (drills), then numbered step lines,
                            which formatProblemHtml renders as a list.
  data/drill-diagrams.json  same shape as data/puzzle-diagrams.json:
                            {version, format, source, diagrams:
                             {packId: {n: {base64, bytes, sha256,
                                           width, height}}}}.
                            Crops are taken from the problem pages of the
                            source PDFs (never the solutions pages), so a
                            crop cannot leak a worked solution.

Diagram count note: the TeX sources contain 81 \\fig occurrences, but 35 of
them are repeats inside the solution restatements of the same problem
(AMC 8 Geometry 15, AMC 10 Geometry 17, AMC 10 Counting 3). The unique
problem diagrams are 46, keyed pack -> problem number.

Usage:
  python3 scripts/build-drill-data.py [--drill-dir DIR] [--sampler-dir DIR]
                                      [--out-dir DIR] [--contact-sheet PATH]
                                      [--dpi N] [--skip-diagrams]

Defaults resolve relative to this repo:
  drill-dir    ../drill-v3
  sampler-dir  ../../hidden_files/free-drill-2026-12-20
  out-dir      data/

Requires: pdftotext, pdftoppm (poppler), Python PIL. Output is
deterministic for identical inputs (fixed pack/problem order, PNG encoding
with no timestamps).
"""

import argparse
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# product id -> (tex/pdf basename, level, subject)
PACKS = [
    ("free-challenge-sampler", "challenge-sampler", "AMC 8 & AMC 10", "Mixed"),
    ("drill-amc8-number-theory-v2", "amc8-hard-drill-number-theory-v3", "AMC 8", "Number Theory"),
    ("drill-amc8-counting-probability", "amc8-hard-drill-counting-and-probability-v3", "AMC 8", "Counting and Probability"),
    ("drill-amc8-algebra", "amc8-hard-drill-algebra-v3", "AMC 8", "Algebra"),
    ("drill-amc8-geometry-v2", "amc8-hard-drill-geometry-v3", "AMC 8", "Geometry"),
    ("drill-amc10-number-theory", "amc10-hard-drill-number-theory-v3", "AMC 10", "Number Theory"),
    ("drill-amc10-counting-probability", "amc10-hard-drill-counting-and-probability-v3", "AMC 10", "Counting and Probability"),
    ("drill-amc10-algebra", "amc10-hard-drill-algebra-v3", "AMC 10", "Algebra"),
    ("drill-amc10-geometry-v2", "amc10-hard-drill-geometry-v3", "AMC 10", "Geometry"),
]
EXPECTED = {"free-challenge-sampler": 40}


# --------------------------------------------------------------------------
# TeX parsing helpers
# --------------------------------------------------------------------------

def strip_comments(tex):
    out = []
    for line in tex.split("\n"):
        buf, i = [], 0
        while i < len(line):
            if line[i] == "%" and (i == 0 or line[i - 1] != "\\"):
                break
            buf.append(line[i])
            i += 1
        out.append("".join(buf))
    return "\n".join(out)


def read_braced(s, i):
    """s[i] == '{'. Return (content, index just past matching '}')."""
    assert s[i] == "{", s[max(0, i - 20):i + 20]
    depth, j = 0, i
    while j < len(s):
        c = s[j]
        if c == "\\":
            j += 2
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return s[i + 1:j], j + 1
        j += 1
    raise ValueError("unbalanced braces near %r" % s[i:i + 60])


def find_commands(s, name, nargs, optional_arg=False):
    """All \\name calls with `nargs` braced args (and optional [..] first).

    Skips the \\newcommand{\\name} definition because there \\name is
    followed by '}' rather than an argument.
    """
    results = []
    for m in re.finditer(r"\\" + name + r"(?![a-zA-Z])", s):
        i = m.end()
        while i < len(s) and s[i] in " \t":
            i += 1
        if optional_arg and i < len(s) and s[i] == "[":
            j = s.find("]", i)
            if j == -1:
                continue
            i = j + 1
            while i < len(s) and s[i] in " \t\n":
                i += 1
        args, ok = [], True
        for _ in range(nargs):
            while i < len(s) and s[i] in " \t\n":
                i += 1
            if i >= len(s) or s[i] != "{":
                ok = False
                break
            arg, i = read_braced(s, i)
            args.append(arg)
        if ok:
            results.append((m.start(), args, i))
    return results


def remove_figs(text):
    """Remove \\fig{...} blocks. Return (text, count)."""
    count = 0
    while True:
        m = re.search(r"\\fig(?![a-zA-Z])\s*\{", text)
        if not m:
            return text, count
        _, end = read_braced(text, m.end() - 1)
        text = text[:m.start()] + " " + text[end:]
        count += 1


def extract_ans(text):
    """Last \\ans{...} or \\ansX in text, as raw LaTeX content, or None."""
    found = None
    for m in re.finditer(r"\\ans(?![a-zA-Z])", text):
        i = m.end()
        if i < len(text) and text[i] == "{":
            found, _ = read_braced(text, i)
        elif i < len(text) and not text[i].isspace():
            found = text[i]
    return found


# --------------------------------------------------------------------------
# TeX -> clean text (keeping $...$ math for KaTeX)
# --------------------------------------------------------------------------

def _unwrap_command(text, name):
    """Replace \\name{...} with its braced content (balanced)."""
    while True:
        m = re.search(r"\\" + name + r"(?![a-zA-Z])\s*\{", text)
        if not m:
            return text
        inner, end = read_braced(text, m.end() - 1)
        text = text[:m.start()] + inner + text[end:]


def _clean_math(seg):
    # \ans{...} / \ansX inside math: keep just the content.
    while True:
        m = re.search(r"\\ans(?![a-zA-Z])", seg)
        if not m:
            break
        i = m.end()
        if i < len(seg) and seg[i] == "{":
            inner, end = read_braced(seg, i)
            seg = seg[:m.start()] + inner + seg[end:]
        elif i < len(seg) and not seg[i].isspace():
            seg = seg[:m.start()] + seg[i] + seg[i + 1:]
        else:
            seg = seg[:m.start()] + seg[i:]
    return seg.strip()


def _clean_prose(seg):
    # \ans{...} outside math becomes its own $...$ span.
    while True:
        m = re.search(r"\\ans(?![a-zA-Z])", seg)
        if not m:
            break
        i = m.end()
        if i < len(seg) and seg[i] == "{":
            inner, end = read_braced(seg, i)
            seg = seg[:m.start()] + "$" + inner.strip() + "$" + seg[end:]
        elif i < len(seg) and not seg[i].isspace():
            seg = seg[:m.start()] + "$" + seg[i] + "$" + seg[i + 1:]
        else:
            seg = seg[:m.start()] + seg[i:]
    for name in ("textbf", "emph", "textit", "text", "underline", "mbox"):
        seg = _unwrap_command(seg, name)
    # Drop spacing/font commands with a braced arg, then bare ones.
    seg = re.sub(r"\\(vspace|hspace|needspace|fontsize)\s*\{[^}]*\}(\s*\{[^}]*\})?", " ", seg)
    seg = re.sub(r"\\(small|large|Large|bfseries|itshape|sffamily|selectfont|"
                 r"centering|noindent|par)\b", " ", seg)
    seg = seg.replace("\\%", "%").replace("\\&", "&").replace("\\#", "#")
    seg = seg.replace("\\_", "_").replace("\\{", "{").replace("\\}", "}")
    seg = seg.replace("\\ldots", "...").replace("\\cdots", "...")
    seg = seg.replace("\\textperiodcentered", "·")
    seg = seg.replace("``", '"').replace("''", '"').replace("`", "'")
    seg = seg.replace("---", " - ").replace("--", "-")
    seg = seg.replace("~", " ")
    seg = re.sub(r"\\\\(\[[^\]]*\])?", " ", seg)  # line breaks
    # Any remaining bare command in prose: drop the backslash word.
    seg = re.sub(r"\\[a-zA-Z]+", " ", seg)
    seg = seg.replace("{", "").replace("}", "")
    return seg


def clean_text(text):
    """Clean one paragraph of TeX, preserving $...$ / $$...$$ math."""
    text = text.replace("\\[", "\x02").replace("\\]", "\x03")
    parts = re.split(r"(\$\$.*?\$\$|\$[^$]*\$)", text, flags=re.S)
    out = []
    for part in parts:
        if part.startswith("$$") and part.endswith("$$") and len(part) > 4:
            out.append("$$" + _clean_math(part[2:-2]) + "$$")
        elif part.startswith("$") and part.endswith("$") and len(part) > 1:
            out.append("$" + _clean_math(part[1:-1]) + "$")
        else:
            seg = part.replace("\x02", "$$").replace("\x03", "$$")
            # Display math that was \[...\] now sits in a prose segment;
            # recurse once so its interior is treated as math.
            if "$$" in seg:
                out.append(clean_text(seg))
            else:
                out.append(_clean_prose(seg))
    text = "".join(out)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" +([,.;:!?])", r"\1", text)
    text = re.sub(r"\(\s+", "(", text)
    text = re.sub(r"\s+\)", ")", text)
    # Merge adjacent math spans ("$21\\cdot 10=$ $210$" from an \\ans
    # right after math) and restore a space after punctuation before math.
    text = re.sub(r"(?<![\\$])\$\s+\$(?!\$)", " ", text)
    text = re.sub(r"([,;:])\$", r"\1 $", text)
    return text.strip()


def clean_solution(raw):
    """TeX solution body -> paragraphs + numbered step lines."""
    raw, _ = remove_figs(raw)
    raw = re.sub(r"\\begin\{enumerate\}(\[[^\]]*\])?", r"\\par", raw)
    raw = raw.replace("\\end{enumerate}", "\\par")
    raw = raw.replace("\\item", "\\par\x01")
    chunks = re.split(r"\\par(?![a-zA-Z])", raw)
    blocks = []  # ("para", text) or ("step", text)
    for chunk in chunks:
        is_step = chunk.lstrip().startswith("\x01")
        chunk = chunk.replace("\x01", " ")
        text = clean_text(chunk)
        if not text:
            continue
        m = re.match(r"^Step\s+\d+\s*:\s*(.*)$", text, flags=re.S)
        if m:
            is_step, text = True, m.group(1).strip()
        else:
            m = re.match(r"^(\d+)\.\s+(.*)$", text, flags=re.S)
            if m and not text.startswith("$$"):
                is_step, text = True, m.group(2).strip()
        # Display math gets its own paragraph so renderers can center it.
        if "$$" in text:
            for piece in re.split(r"(\$\$.*?\$\$)", text, flags=re.S):
                piece = piece.strip()
                if piece:
                    blocks.append(("para", piece))
            continue
        blocks.append(("step" if is_step else "para", text))
    out, step_no, i = [], 0, 0
    while i < len(blocks):
        kind, text = blocks[i]
        if kind == "step":
            lines = []
            while i < len(blocks) and blocks[i][0] == "step":
                step_no += 1
                lines.append("%d. %s" % (step_no, blocks[i][1]))
                i += 1
            out.append("\n".join(lines))
        else:
            out.append(text)
            i += 1
    return "\n\n".join(out).strip()


# --------------------------------------------------------------------------
# Answer plain text
# --------------------------------------------------------------------------

SUP = {"0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵",
       "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "+": "⁺"}
SUB = {"0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅",
       "6": "₆", "7": "₇", "8": "₈", "9": "₉", "-": "₋"}


def _plain_arg(s):
    return answer_text(s)


def answer_text(latex):
    s = latex.strip()
    # Two-arg commands first (balanced).
    for name, fmt in (("dfrac", "frac"), ("frac", "frac"), ("binom", "binom")):
        while True:
            m = re.search(r"\\" + name + r"(?![a-zA-Z])\s*", s)
            if not m:
                break
            i = m.end()
            args = []
            for _ in range(2):
                if i < len(s) and s[i] == "{":
                    a, i = read_braced(s, i)
                elif i < len(s):
                    a, i = s[i], i + 1
                else:
                    a = ""
                args.append(_plain_arg(a))
            if fmt == "frac":
                num, den = args
                if re.search(r"[+\- ]", num) and not re.fullmatch(r"-?\d+", num):
                    num = "(" + num + ")"
                if re.search(r"[+\- ×·/]", den):
                    den = "(" + den + ")"
                rep = num + "/" + den
            else:
                rep = "C(%s, %s)" % tuple(args)
            s = s[:m.start()] + rep + s[i:]
    for name in ("sqrt",):
        while True:
            m = re.search(r"\\" + name + r"(?![a-zA-Z])(\[[^\]]*\])?\s*", s)
            if not m:
                break
            i = m.end()
            if i < len(s) and s[i] == "{":
                a, i = read_braced(s, i)
            elif i < len(s):
                a, i = s[i], i + 1
            else:
                a = ""
            a = _plain_arg(a)
            rep = "√" + (a if re.fullmatch(r"[0-9a-zA-Z]", a) else "(" + a + ")")
            s = s[:m.start()] + rep + s[i:]
    for name in ("text", "overline", "underline", "textbf", "emph"):
        s = _unwrap_command(s, name)
        # content of \text{...} may itself need plain conversion only if it
        # held commands; it normally holds words/units, so leave as-is.
    s = re.sub(r"\^\{\\circ\}", "°", s)
    s = re.sub(r"\^\\circ", "°", s)

    def sup_sub(m):
        table = SUP if m.group(1) == "^" else SUB
        body = m.group(2) if m.group(2) is not None else m.group(3)
        if all(c in table for c in body):
            return "".join(table[c] for c in body)
        return m.group(1) + "(" + answer_text(body) + ")"

    s = re.sub(r"([\^_])(?:\{([^{}]*)\}|([0-9a-zA-Z]))", sup_sub, s)
    repl = {"\\pi": "π", "\\times": "×", "\\cdot": "·", "\\div": "÷",
            "\\le": "≤", "\\ge": "≥", "\\ne": "≠", "\\pm": "±",
            "\\angle": "∠", "\\infty": "∞", "\\ldots": "...",
            "\\cdots": "...", "\\ell": "ℓ", "\\omega": "ω",
            "\\lfloor": "⌊", "\\rfloor": "⌋", "\\%": "%", "\\$": "$",
            "\\&": "&", "\\{": "{", "\\}": "}", "\\,": " ", "\\!": "",
            "\\ ": " ", "~": " "}
    for k, v in repl.items():
        s = s.replace(k, v)
    s = re.sub(r"\\(left|right)\b", "", s)
    s = re.sub(r"\\[a-zA-Z]+", "", s)
    s = s.replace("{,}", ",").replace("{", "").replace("}", "")
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r" +([,.;:!?°])", r"\1", s)
    return s


# --------------------------------------------------------------------------
# Pack parsing
# --------------------------------------------------------------------------

def parse_pack(tex_path, pack_id):
    tex = strip_comments(open(tex_path, encoding="utf-8").read())
    body = tex[tex.find("\\begin{document}"):]
    is_sampler = pack_id == "free-challenge-sampler"

    # Problems in document order; a standalone \fig after a \prob belongs
    # to that problem, a \fig inside the \prob arg belongs to it too.
    probs = find_commands(body, "prob", 1, optional_arg=True)
    fig_calls = find_commands(body, "fig", 1)
    sol_calls = find_commands(body, "sol", 3)
    first_sol = sol_calls[0][0] if sol_calls else len(body)

    problems = []
    for idx, (pos, args, end) in enumerate(probs):
        prompt_raw, inside = remove_figs(args[0])
        problems.append({
            "n": idx + 1, "pos": pos, "end": end,
            "prompt_raw": prompt_raw, "hasDiagram": inside > 0,
        })
    # Standalone figs in the problems section attach to the preceding prob.
    prob_spans = [(p["pos"], p["end"]) for p in problems]
    for pos, _args, _end in fig_calls:
        if pos >= first_sol:
            continue  # solution-section repeat, not a new diagram
        if any(a <= pos < b for a, b in prob_spans):
            continue  # already counted inside the \prob arg
        owner = None
        for p in problems:
            if p["pos"] < pos:
                owner = p
        if owner is None:
            raise ValueError("%s: standalone fig before problem 1" % pack_id)
        owner["hasDiagram"] = True

    sols = {}
    for _pos, args, _end in sol_calls:
        n = int(args[0].strip())
        sols[n] = args[2]

    hints = {}
    if is_sampler:
        for m in re.finditer(r"\\hint\{(\d+)\}(.*?)\\closehint", body, flags=re.S):
            hints[int(m.group(1))] = clean_text(m.group(2))

    # Difficulty bands.
    if is_sampler:
        # Sections: \levelhead{AMC 8 Level}... \subjecthead{Geometry}...
        events = []
        for m in re.finditer(r"\\levelhead\{(AMC \d+) Level\}", body):
            if m.start() < first_sol:
                events.append((m.start(), "level", m.group(1)))
        for pos, args, _e in find_commands(body, "subjecthead", 2):
            if pos < first_sol:
                events.append((pos, "subject", clean_text(args[0])))
        events.sort()
        level = subject = None
        ei = 0
        for p in problems:
            while ei < len(events) and events[ei][0] < p["pos"]:
                if events[ei][1] == "level":
                    level = events[ei][2]
                else:
                    subject = events[ei][2]
                ei += 1
            p["level"], p["subject"] = level, subject
            p["difficulty"] = "%s · %s" % (level, subject)
    else:
        m = re.search(
            r"Easy\}?\s*Q1--(\d+).*?Medium\}?\s*Q(\d+)--(\d+).*?Hard\}?\s*Q(\d+)--(\d+)",
            body, flags=re.S)
        if not m:
            raise ValueError("%s: difficulty ranges not found" % pack_id)
        easy_end, med_end = int(m.group(1)), int(m.group(3))
        for p in problems:
            p["difficulty"] = ("Easy" if p["n"] <= easy_end
                               else "Medium" if p["n"] <= med_end else "Hard")

    out = []
    for p in problems:
        n = p["n"]
        if n not in sols:
            raise ValueError("%s problem %d: no solution" % (pack_id, n))
        sol_raw = sols[n]
        ans = extract_ans(sol_raw)
        if ans is None:
            raise ValueError("%s problem %d: no \\ans in solution" % (pack_id, n))
        solution = clean_solution(sol_raw)
        if is_sampler:
            hint = hints.get(n, "")
            level, subject = p["level"], p["subject"]
        else:
            km = re.match(r"Key idea:\s*(.+?)(?:\n\n|\n\d+\.|\Z)", solution, flags=re.S)
            if not km:
                raise ValueError("%s problem %d: no Key idea" % (pack_id, n))
            hint = km.group(1).strip()
            hint = hint[0].upper() + hint[1:] if hint else hint
            level = subject = None  # filled from pack metadata by caller
        out.append({
            "n": n,
            "difficulty": p["difficulty"],
            "level": level,
            "subject": subject,
            "prompt": clean_text(p["prompt_raw"]),
            "hint": hint,
            "answer": "$" + ans.strip() + "$",
            "answerText": answer_text(ans),
            "solution": solution,
            "hasDiagram": bool(p["hasDiagram"]),
        })
    # Cross-check every extracted answer against the pack's own answer
    # key table (degree answers are keyed without ^\\circ there).
    key = parse_answer_key(body)
    if key:
        def norm(v):
            v = v.strip().strip("$").replace(" ", "").replace("{", "").replace("}", "")
            return v.replace("^\\circ", "")
        for p in out:
            if p["n"] in key and norm(key[p["n"]]) != norm(p["answer"]):
                raise ValueError("%s problem %d: answer %s != answer key %s"
                                 % (pack_id, p["n"], p["answer"], key[p["n"]]))
    return out, len(fig_calls)


def parse_answer_key(body):
    """{n: raw answer} from the Answer Key tabular, or {} if absent."""
    start = body.find("Answer Key")
    if start == -1:
        return {}
    seg = body[start:]
    end = seg.find("Worked Solutions")
    if end != -1:
        seg = seg[:end]
    m = re.search(r"\\begin\{tabular\}.*?\\end\{tabular\}", seg, flags=re.S)
    if not m:
        return {}
    cells = []
    for row in m.group(0).split("\\\\"):
        cells += [c.strip() for c in row.replace("\\hline", "").split("&")]
    key, i = {}, 0
    while i < len(cells) - 1:
        num = re.search(r"(\d+)\s*\}?$", cells[i])
        if num:
            key[int(num.group(1))] = cells[i + 1]
            i += 2
        else:
            i += 1
    return key


# --------------------------------------------------------------------------
# Diagram cropping from the problem pages of the source PDF
# --------------------------------------------------------------------------

def pdf_words(pdf_path):
    """pdftotext -bbox -> list of pages, each a list of word dicts."""
    xml = subprocess.run(["pdftotext", "-bbox", pdf_path, "-"],
                         check=True, capture_output=True, text=True).stdout
    root = ET.fromstring(xml)
    ns = {"x": "http://www.w3.org/1999/xhtml"}
    pages = []
    for page in root.iter("{%s}page" % ns["x"]):
        words = []
        for w in page.iter("{%s}word" % ns["x"]):
            words.append({
                "text": w.text or "",
                "x0": float(w.get("xMin")), "y0": float(w.get("yMin")),
                "x1": float(w.get("xMax")), "y1": float(w.get("yMax")),
            })
        pages.append(words)
    return pages


def locate_problems(pages, count):
    """Find (page_index, x, y_top) for problems 1..count in order.

    Problem numbers render as a lone "N." word at the left text margin on
    the problem pages, which come before the Answer Key / Hints pages.
    Restrict to pages before the first page whose large heading words
    include "Answer" + "Key" or "Hints", then take the first in-order
    sequence of margin "N." words.
    """
    cutoff = len(pages)
    for i, words in enumerate(pages):
        texts = [w["text"] for w in words]
        big = [w["text"] for w in words if w["y1"] - w["y0"] > 16]
        if ("Answer" in big and "Key" in big) or "Hints" in big:
            cutoff = i
            break
    found = {}
    want = 1
    for i in range(cutoff):
        for w in pages[i]:
            if want > count:
                break
            if w["text"] == "%d." % want and w["x0"] < 80 and w["y0"] > 45:
                found[want] = (i, w["x0"], w["y0"])
                want += 1
    if want != count + 1:
        raise ValueError("located %d of %d problems in PDF" % (want - 1, count))
    return found, cutoff


def render_page(pdf_path, page_index, dpi, tmpdir):
    prefix = os.path.join(tmpdir, "page")
    subprocess.run(["pdftoppm", "-png", "-r", str(dpi),
                    "-f", str(page_index + 1), "-l", str(page_index + 1),
                    "-singlefile", pdf_path, prefix],
                   check=True, capture_output=True)
    return Image.open(prefix + ".png").convert("RGB")


def ink_mask(img):
    """Boolean-ish mask (as 'L' image, 255 = ink) ignoring the pale
    watermark: ink is dark or strongly saturated."""
    px = img.load()
    mask = Image.new("L", img.size, 0)
    mp = mask.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if min(r, g, b) < 190 or (max(r, g, b) - min(r, g, b)) > 55:
                mp[x, y] = 255
    return mask


def crop_diagram(img, words, prob_y, next_y, margin_x, dpi,
                 prompt_bottom_override=None):
    """Crop the diagram between the problem text and the next problem.

    The prompt's text lines start at the left margin; the diagram starts
    below the last such line. A full-width banner/rule below the diagram
    (next section head) ends the crop. The result is trimmed to ink with
    a small white pad.
    """
    scale = dpi / 72.0
    # Prompt text lines start at the left margin and are contiguous.
    # Watermark words are huge; ignore them. The first margin line after
    # a gap (next section head) bounds the crop from below.
    lines = {}
    for w in words:
        if w["y1"] - w["y0"] > 20:
            continue
        if prob_y - 6 <= w["y0"] < min(next_y, 740):
            lines.setdefault(round(w["y0"] / 6), []).append(w)
    margin_lines = []
    for line in lines.values():
        if min(w["x0"] for w in line) <= margin_x + 6:
            margin_lines.append((min(w["y0"] for w in line),
                                 max(w["y1"] for w in line)))
    margin_lines.sort()
    prompt_bottom, prev_top, bottom_bound = prob_y, None, min(next_y, 746.0)
    if prompt_bottom_override is not None:
        # Diagram flowed to the top of the next page: no prompt text here.
        prompt_bottom = prompt_bottom_override
        margin_lines = []
    for top, bottom in margin_lines:
        if prev_top is not None and top - prev_top > 24:
            bottom_bound = min(bottom_bound, top - 4)
            break
        prompt_bottom = max(prompt_bottom, bottom)
        prev_top = top
    y0 = int((prompt_bottom + 2) * scale)
    y1 = int(bottom_bound * scale)
    x0 = int((margin_x - 14) * scale)
    x1 = int((612 - margin_x + 14) * scale)
    band = img.crop((x0, y0, x1, y1))
    mask = ink_mask(band)
    # Cut at a full-width banner/rule row (>=92% ink across the band)
    # that sits below some diagram ink: that is the next section head.
    bw, bh = band.size
    mp = mask.load()
    seen_ink = False
    cut = bh
    for y in range(bh):
        row_ink = sum(1 for x in range(0, bw, 4) if mp[x, y])
        frac = row_ink / max(1, len(range(0, bw, 4)))
        if frac > 0.02:
            seen_ink = True
        if seen_ink and frac >= 0.92 and y > 8:
            # Only cut if there is a blank gap just above the banner.
            gap = all(not any(mp[x, yy] for x in range(0, bw, 4))
                      for yy in range(max(0, y - 6), y))
            if gap:
                cut = y
                break
    if cut < bh:
        band = band.crop((0, 0, bw, cut))
        mask = mask.crop((0, 0, bw, cut))
    bbox = mask.getbbox()
    if bbox is None:
        raise ValueError("no diagram ink found in crop band")
    pad = max(6, int(0.05 * dpi))
    left = max(0, bbox[0] - pad)
    top = max(0, bbox[1] - pad)
    right = min(band.size[0], bbox[2] + pad)
    bottom = min(band.size[1], bbox[3] + pad)
    return band.crop((left, top, right, bottom))


def extract_diagrams(pdf_path, wanted, count, dpi):
    """wanted: set of problem numbers with diagrams. Returns {n: PIL Image}."""
    pages = pdf_words(pdf_path)
    located, _cutoff = locate_problems(pages, count)
    out = {}
    with tempfile.TemporaryDirectory() as tmp:
        cache = {}
        for n in sorted(wanted):
            page_i, margin_x, y_top = located[n]
            if n < count and located[n + 1][0] == page_i:
                next_y = located[n + 1][2] - 7
            else:
                next_y = 746.0  # above the footer (top ~751pt)
            if page_i not in cache:
                cache[page_i] = render_page(pdf_path, page_i, dpi, tmp)
            try:
                out[n] = crop_diagram(cache[page_i], pages[page_i],
                                      y_top, next_y, margin_x, dpi)
            except ValueError:
                # Diagram may have flowed to the top of the next page
                # (problem text at the foot of this page).
                if n >= count or located[n + 1][0] != page_i + 1:
                    raise ValueError("%s problem %d: no diagram ink found"
                                     % (pdf_path, n))
                nxt = page_i + 1
                if nxt not in cache:
                    cache[nxt] = render_page(pdf_path, nxt, dpi, tmp)
                out[n] = crop_diagram(cache[nxt], pages[nxt], 52.0,
                                      located[n + 1][2] - 7, margin_x, dpi,
                                      prompt_bottom_override=52.0)
    return out


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--drill-dir", default=os.path.join(REPO, "..", "drill-v3"))
    ap.add_argument("--sampler-dir",
                    default=os.path.join(REPO, "..", "..", "hidden_files",
                                         "free-drill-2026-12-20"))
    ap.add_argument("--out-dir", default=os.path.join(REPO, "data"))
    ap.add_argument("--dpi", type=int, default=200)
    ap.add_argument("--skip-diagrams", action="store_true")
    ap.add_argument("--contact-sheet", default=None,
                    help="also write a PNG contact sheet of all crops here")
    args = ap.parse_args()

    titles = {}
    shop_path = os.path.join(REPO, "data", "shop-products.json")
    if os.path.exists(shop_path):
        for p in json.load(open(shop_path)).get("products", []):
            titles[p["id"]] = p.get("title", p["id"])

    packs, diagrams, total_figs, total_unique = {}, {}, 0, 0
    sheet_items = []
    for pack_id, base, level, subject in PACKS:
        src_dir = args.sampler_dir if pack_id == "free-challenge-sampler" else args.drill_dir
        tex_path = os.path.join(src_dir, base + ".tex")
        pdf_path = os.path.join(src_dir, base + ".pdf")
        problems, fig_total = parse_pack(tex_path, pack_id)
        expected = EXPECTED.get(pack_id, 50)
        if len(problems) != expected:
            raise ValueError("%s: %d problems, expected %d"
                             % (pack_id, len(problems), expected))
        for p in problems:
            if p["level"] is None:
                p["level"] = level
            if p["subject"] is None:
                p["subject"] = subject
        wanted = {p["n"] for p in problems if p["hasDiagram"]}
        total_figs += fig_total
        total_unique += len(wanted)
        packs[pack_id] = {
            "id": pack_id,
            "title": titles.get(pack_id, pack_id),
            "level": level,
            "subject": subject,
            "source": base + ".tex",
            "problemCount": len(problems),
            "problems": problems,
        }
        diagrams[pack_id] = {}
        if wanted and not args.skip_diagrams:
            crops = extract_diagrams(pdf_path, wanted, len(problems), args.dpi)
            for n in sorted(crops):
                buf = io.BytesIO()
                crops[n].save(buf, format="PNG", optimize=True)
                data = buf.getvalue()
                diagrams[pack_id][str(n)] = {
                    "base64": base64.b64encode(data).decode("ascii"),
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                    "width": crops[n].size[0],
                    "height": crops[n].size[1],
                }
                sheet_items.append((pack_id, n, crops[n]))
        print("%-38s %2d problems, %2d diagrams (%d \\fig in tex)"
              % (pack_id, len(problems), len(wanted), fig_total))

    os.makedirs(args.out_dir, exist_ok=True)
    packs_doc = {
        "version": 1,
        "source": "Built by scripts/build-drill-data.py from files/drill-v3/*.tex "
                  "and hidden_files/free-drill-2026-12-20/challenge-sampler.tex. "
                  "Contains answers and solutions: serve only to entitled users.",
        "packs": packs,
    }
    diagrams_doc = {
        "version": 1,
        "format": "png-base64",
        "source": "Original diagram crops from the problem pages of the "
                  "drill/sampler source PDFs (scripts/build-drill-data.py)",
        "diagrams": diagrams,
    }
    for name, doc in (("drill-packs.json", packs_doc),
                      ("drill-diagrams.json", diagrams_doc)):
        path = os.path.join(args.out_dir, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, indent=1)
            f.write("\n")
        print("wrote %s (%d bytes)" % (path, os.path.getsize(path)))
    print("total: %d packs, %d problems, %d unique diagrams, "
          "%d \\fig occurrences in TeX (rest are solution repeats)"
          % (len(packs), sum(p["problemCount"] for p in packs.values()),
             total_unique, total_figs))

    if args.contact_sheet and sheet_items:
        cols, cell_w, cell_h, label_h = 4, 460, 330, 22
        rows = (len(sheet_items) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * cell_w, rows * (cell_h + label_h)), "white")
        draw = ImageDraw.Draw(sheet)
        for idx, (pack_id, n, img) in enumerate(sheet_items):
            cx, cy = (idx % cols) * cell_w, (idx // cols) * (cell_h + label_h)
            thumb = img.copy()
            thumb.thumbnail((cell_w - 12, cell_h - 12))
            sheet.paste(thumb, (cx + 6, cy + label_h + 6))
            draw.rectangle([cx, cy, cx + cell_w - 1, cy + cell_h + label_h - 1],
                           outline=(180, 180, 180))
            draw.text((cx + 6, cy + 5),
                      "%s #%d %dx%d" % (pack_id, n, img.size[0], img.size[1]),
                      fill=(0, 0, 0))
        sheet.save(args.contact_sheet)
        print("wrote contact sheet %s (%d crops)"
              % (args.contact_sheet, len(sheet_items)))


if __name__ == "__main__":
    main()
