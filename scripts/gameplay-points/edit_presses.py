#!/usr/bin/env python3
"""Correct the lap presses behind a gameplay block's points.

Times are seconds from the activity's start. Moving a press is a remove and an
add. The edits given replace any saved before; the laps themselves are never
changed, so '{}' undoes everything. Opt the block in on its page first.

    edit_presses.py DB ACTIVITY_ID                    show presses and saved edits
    edit_presses.py DB ACTIVITY_ID BLOCK_START JSON   e.g. 3454 '{"add":[7025],"remove":[7071]}'
"""
import datetime
import json
import sqlite3
import sys


def show(db, activity):
    laps = db.execute(
        "select StartTimeGmt from ActivityLaps where ActivityId=? and StartTimeGmt is not null order by StartTimeGmt",
        (activity,),
    ).fetchall()
    starts = [datetime.datetime.fromisoformat(s[:19]) for (s,) in laps]
    local = db.execute("select StartTimeLocal from Activities where Id=?", (activity,)).fetchone()[0]
    clock = datetime.datetime.fromisoformat(local[:19]) if local else None
    for lap_start in starts:
        sec = round((lap_start - starts[0]).total_seconds())
        print(sec, (clock + datetime.timedelta(seconds=sec)).strftime("%H:%M:%S") if clock else "")
    for row in db.execute(
        "select BlockStartSeconds, Enabled, PressEditsJson from GameplayAnalyses where ActivityId=?", (activity,)
    ):
        print("block", row[0], "enabled" if row[1] else "hidden", "edits", row[2])


def main(args):
    if len(args) not in (2, 4):
        sys.exit(__doc__)
    db = sqlite3.connect(args[0])
    activity = int(args[1])
    if len(args) == 2:
        show(db, activity)
        return
    block = int(args[2])
    edits = json.loads(args[3])
    if not isinstance(edits, dict) or set(edits) - {"add", "remove"} or not all(
        isinstance(v, list) and all(isinstance(x, int) and x >= 0 for x in v) for v in edits.values()
    ):
        sys.exit('edits must look like {"add":[seconds],"remove":[seconds]}')
    where = (activity, block)
    old = db.execute(
        "select PressEditsJson from GameplayAnalyses where ActivityId=? and BlockStartSeconds=?", where
    ).fetchone()
    if old is None:
        sys.exit("that block has not been opted in")
    with db:
        db.execute(
            "update GameplayAnalyses set PressEditsJson=? where ActivityId=? and BlockStartSeconds=?",
            (json.dumps(edits) if edits else None, *where),
        )
    print("was", old[0])
    print("now", json.dumps(edits) if edits else None)


if __name__ == "__main__":
    main(sys.argv[1:])
