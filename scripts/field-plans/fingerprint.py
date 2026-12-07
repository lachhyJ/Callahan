#!/usr/bin/env python3
"""Prints the fingerprint of each Field section of the program document, to put
in field-plans.json after redoing a plan. Mirrors FieldPlans.Fingerprint and the
heading rules in ProgramController.

    python3 scripts/field-plans/fingerprint.py "<path to the program .md>"
"""
import hashlib
import re
import sys

HEADINGS = {
    "field-1": re.compile(r"^Field\s+1\s*[—–-]\s*\S", re.IGNORECASE),
    "field-2": re.compile(r"^Field\s+2\s*[—–-]\s*\S", re.IGNORECASE),
}


def level(line):
    return len(line) - len(line.lstrip("#"))


def section(lines, heading):
    for start, line in enumerate(lines):
        if level(line) and heading.match(line.lstrip("# ")):
            end = next((i for i in range(start + 1, len(lines))
                        if 0 < level(lines[i]) <= level(line)), len(lines))
            return "\n".join(lines[start + 1:end])
    return None


def fingerprint(body):
    kept = [l.rstrip() for l in body.split("\n")]
    return hashlib.sha256("\n".join(l for l in kept if l).encode()).hexdigest()[:16]


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8-sig") as f:
        doc = f.read().splitlines()
    for key, heading in HEADINGS.items():
        body = section(doc, heading)
        print(key, fingerprint(body) if body is not None else "SECTION NOT FOUND")
