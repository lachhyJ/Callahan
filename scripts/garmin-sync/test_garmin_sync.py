#!/usr/bin/env python3
"""Tests for the parsing half of garmin_sync.py: what a Garmin response turns into
before it is sent to Callahan. Every payload is made up and nothing touches the
network, but importing the module needs requirements.txt installed.

    python3 -m unittest test_garmin_sync      # from this directory
"""
import json
import unittest
from datetime import date
from unittest import mock

import requests

import garmin_sync as g

DAY = "2026-03-10"
OTHER_DAY = "2026-03-09"
T0 = 1_770_000_000_000


class FakeClient:
    """Returns canned replies and records which activity was asked for."""

    def __init__(self, splits=None, details=None):
        self.splits, self.details, self.asked = splits, details, []

    def get_activity_splits(self, activity_id):
        self.asked.append(activity_id)
        return self.splits

    def get_activity_details(self, activity_id, maxchart, maxpoly):
        self.asked.append(activity_id)
        return self.details


def stream(keys, rows):
    """A get_activity_details reply. The descriptors are listed in reverse, so a
    reader that goes by list position instead of metricsIndex picks the wrong column."""
    descriptors = [{"key": k, "metricsIndex": i} for i, k in enumerate(keys)]
    return {"metricDescriptors": descriptors[::-1], "activityDetailMetrics": [{"metrics": r} for r in rows]}


class Numbers(unittest.TestCase):
    def test_to_int(self):
        for value, expected in [(None, None), (0, 0), (266.0, 266), (141.4, 141), (141.6, 142)]:
            with self.subTest(value=value):
                self.assertEqual(g.to_int(value), expected)
        self.assertIsInstance(g.to_int(266.0), int)

    def test_to_float(self):
        self.assertIsNone(g.to_float(None))
        self.assertEqual(g.to_float(0), 0.0)
        self.assertIsInstance(g.to_float(3), float)


class ActivityPayload(unittest.TestCase):
    def test_maps_summary(self):
        activity = {"activityId": 123, "activityName": "Test Run", "startTimeLocal": "2026-03-10 07:15:00",
                    "distance": 5432.16, "duration": 1799.6, "calories": 310.0, "averageHR": 151.7,
                    "somethingElse": [1, 2]}
        p = g.to_payload(activity, "Running")
        self.assertEqual(json.loads(p.pop("rawJson")), activity)
        self.assertEqual(p, {"date": DAY, "type": "Running", "durationSeconds": 1800, "distanceKm": 5.432,
                             "calories": 310, "avgHeartRate": 152, "notes": "Test Run", "source": "Garmin",
                             "garminActivityId": "123"})

    def test_date_with_t_separator(self):
        self.assertEqual(g.to_payload({"startTimeLocal": "2026-03-10T07:15:00"}, "Running")["date"], DAY)

    def test_missing_fields(self):
        p = g.to_payload({"activityName": ""}, "Ultimate")
        for key in ("date", "distanceKm", "calories", "avgHeartRate", "notes", "garminActivityId"):
            with self.subTest(key=key):
                self.assertIsNone(p[key])
        self.assertEqual(p["durationSeconds"], 0)

    def test_zero_distance_is_not_missing(self):
        self.assertEqual(g.to_payload({"distance": 0.0}, "Running")["distanceKm"], 0)


class StrengthPayload(unittest.TestCase):
    def test_local_date_but_utc_start(self):
        # A morning session in Melbourne is still the day before in GMT.
        p = g.to_strength_payload({"startTimeLocal": "2026-03-10 07:00:00", "startTimeGMT": "2026-03-09 20:00:00"})
        self.assertEqual(p["date"], DAY)
        self.assertEqual(p["startedAt"], "2026-03-09T20:00:00Z")

    def test_rounds_load_and_effects(self):
        p = g.to_strength_payload({"activityTrainingLoad": 28.5265808105469, "aerobicTrainingEffect": 1.26,
                                   "anaerobicTrainingEffect": 0.0, "duration": 3600.4})
        self.assertEqual((p["activityTrainingLoad"], p["aerobicTrainingEffect"], p["anaerobicTrainingEffect"]),
                         (29, 1.3, 0.0))
        self.assertEqual(p["durationSeconds"], 3600)

    def test_missing_fields(self):
        p = g.to_strength_payload({})
        for key in ("garminActivityId", "date", "startedAt", "calories", "avgHeartRate", "activityTrainingLoad",
                    "aerobicTrainingEffect", "anaerobicTrainingEffect", "trainingEffectLabel", "notes"):
            with self.subTest(key=key):
                self.assertIsNone(p[key])
        self.assertEqual(p["durationSeconds"], 0)


def status_entry(day=DAY, code=7, **extra):
    return {"calendarDate": day, "trainingStatus": code, "trainingStatusFeedbackPhrase": f"PHRASE_{code}",
            "acuteTrainingLoadDTO": {"dailyTrainingLoadAcute": 410.4, "dailyTrainingLoadChronic": 380,
                                     "dailyAcuteChronicWorkloadRatio": 1}, **extra}


def balance_entry(day=DAY, low=500.5, **extra):
    return {"calendarDate": day, "monthlyLoadAerobicLow": low, "monthlyLoadAerobicHigh": 600.25,
            "monthlyLoadAnaerobic": 120.75,
            "monthlyLoadAerobicLowTargetMin": 301.0, "monthlyLoadAerobicLowTargetMax": 602.0,
            "monthlyLoadAerobicHighTargetMin": 403.0, "monthlyLoadAerobicHighTargetMax": 704.0,
            "monthlyLoadAnaerobicTargetMin": 105.0, "monthlyLoadAnaerobicTargetMax": 306.0,
            "trainingBalanceFeedbackPhrase": "BALANCED", **extra}


def training(status=None, vo2=None, balance=None):
    return {"mostRecentTrainingStatus": {"latestTrainingStatusData": status or {}},
            "mostRecentVO2Max": {"generic": vo2},
            "mostRecentTrainingLoadBalance": {"metricsTrainingLoadBalanceDTOMap": balance or {}}}


class TrainingStatus(unittest.TestCase):
    def test_reads_all_three_parts(self):
        out = g.parse_training_status(training(
            {"1": status_entry()}, {"calendarDate": DAY, "vo2MaxPreciseValue": 51.3}, {"1": balance_entry()}), DAY)
        self.assertEqual(out, {
            "trainingStatusCode": 7, "trainingStatusPhrase": "PHRASE_7",
            "acuteLoad": 410, "chronicLoad": 380, "acwrRatio": 1.0, "vo2Max": 51.3,
            "balanceAerobicLow": 500.5, "balanceAerobicHigh": 600.25, "balanceAnaerobic": 120.75,
            "balanceAerobicLowMin": 301, "balanceAerobicLowMax": 602,
            "balanceAerobicHighMin": 403, "balanceAerobicHighMax": 704,
            "balanceAnaerobicMin": 105, "balanceAnaerobicMax": 306, "balancePhrase": "BALANCED"})

    def test_each_part_from_another_day_is_dropped_alone(self):
        parts = {
            "trainingStatusCode": lambda day: {"status": {"1": status_entry(day)}},
            "vo2Max": lambda day: {"vo2": {"calendarDate": day, "vo2MaxPreciseValue": 51.3}},
            "balanceAerobicLow": lambda day: {"balance": {"1": balance_entry(day)}},
        }
        for stale in parts:
            with self.subTest(stale=stale):
                kwargs = {}
                for key, build in parts.items():
                    kwargs.update(build(OTHER_DAY if key == stale else DAY))
                out = g.parse_training_status(training(**kwargs), DAY)
                self.assertEqual({k for k in parts if out[k] is None}, {stale})

    def test_primary_device_wins(self):
        out = g.parse_training_status(training(
            {"1": status_entry(code=3), "2": status_entry(code=7, primaryTrainingDevice=True)},
            balance={"1": balance_entry(low=1.0), "2": balance_entry(low=2.0, primaryTrainingDevice=True)}), DAY)
        self.assertEqual((out["trainingStatusCode"], out["balanceAerobicLow"]), (7, 2.0))

    def test_first_device_when_none_is_primary(self):
        out = g.parse_training_status(training({"1": status_entry(code=3), "2": status_entry(code=7)}), DAY)
        self.assertEqual(out["trainingStatusCode"], 3)

    def test_stale_primary_does_not_fall_back_to_another_device(self):
        out = g.parse_training_status(training(
            {"1": status_entry(code=3), "2": status_entry(OTHER_DAY, primaryTrainingDevice=True)}), DAY)
        self.assertIsNone(out["trainingStatusCode"])

    def test_empty_payloads(self):
        nulls = {"mostRecentTrainingStatus": None, "mostRecentVO2Max": None, "mostRecentTrainingLoadBalance": None}
        for payload in ({}, nulls, training()):
            with self.subTest(payload=payload):
                out = g.parse_training_status(payload, DAY)
                self.assertEqual(set(out.values()), {None})
                self.assertEqual(len(out), 16)


class WeighIns(unittest.TestCase):
    def test_grams_to_kg(self):
        result = {"dailyWeightSummaries": [{
            "summaryDate": OTHER_DAY,
            "latestWeight": {"calendarDate": DAY, "weight": 70123.4, "sourceType": "MANUAL"},
            "allWeightMetrics": [{"weight": 71000.0}, {"weight": 70123.4}]}]}
        self.assertEqual(g.parse_weigh_ins(result), [{"date": DAY, "weightKg": 70.123, "source": "MANUAL"}])

    def test_falls_back_to_summary_date(self):
        result = {"dailyWeightSummaries": [{"summaryDate": DAY, "latestWeight": {"weight": 70000.0}}]}
        self.assertEqual(g.parse_weigh_ins(result), [{"date": DAY, "weightKg": 70.0, "source": None}])

    def test_unusable_days_are_skipped(self):
        days = [{"summaryDate": DAY, "latestWeight": None},
                {"summaryDate": DAY, "latestWeight": {"weight": None}},
                {"latestWeight": {"weight": 70000.0}},
                {"summaryDate": OTHER_DAY, "latestWeight": {"weight": 70000.0}}]
        self.assertEqual([e["date"] for e in g.parse_weigh_ins({"dailyWeightSummaries": days})], [OTHER_DAY])

    def test_nothing_returned(self):
        for result in (None, {}, {"dailyWeightSummaries": None}):
            with self.subTest(result=result):
                self.assertEqual(g.parse_weigh_ins(result), [])


class ShouldReadRecording(unittest.TestCase):
    def read(self, result, day=DAY, first_sync=False, force=False):
        return g.should_read_recording(result, day, first_sync, force, date(2026, 3, 10))

    def test_retries_for_seven_days(self):
        self.assertTrue(self.read({"hasWatchData": False}))
        self.assertTrue(self.read({"hasWatchData": False}, "2026-03-03"))
        self.assertFalse(self.read({"hasWatchData": False}, "2026-03-02"))

    def test_only_an_explicit_false_retries(self):
        # Missing or null: the backend doesn't track watch data for this activity.
        for result in ({}, {"hasWatchData": None}, {"hasWatchData": True}):
            with self.subTest(result=result):
                self.assertFalse(self.read(result))

    def test_first_sync_and_force_ignore_age_and_reply(self):
        self.assertTrue(self.read({"hasWatchData": True}, "2025-01-01", first_sync=True))
        self.assertTrue(self.read({"hasWatchData": True}, "2025-01-01", force=True))


class SampleSpacing(unittest.TestCase):
    def spacing(self, key, times):
        return g._stream_sample_spacing(stream([key], [[t] for t in times]))

    def test_millisecond_and_second_clocks(self):
        self.assertEqual(self.spacing("directTimestamp", [T0, T0 + 2000, T0 + 4000]), 2.0)
        self.assertEqual(self.spacing("sumElapsedDuration", [0, 2, 4]), 2.0)

    def test_timestamp_preferred_over_elapsed(self):
        details = stream(["sumElapsedDuration", "directTimestamp"], [[0, T0], [9, T0 + 1000], [18, T0 + 2000]])
        self.assertEqual(g._stream_sample_spacing(details), 1.0)

    def test_median_of_odd_and_even_gap_counts(self):
        self.assertEqual(self.spacing("sumDuration", [0, 1, 11, 13]), 2.0)  # gaps 1, 10, 2
        self.assertEqual(self.spacing("sumDuration", [0, 1, 4]), 2.0)  # gaps 1, 3

    def test_missing_times_are_skipped(self):
        self.assertEqual(self.spacing("sumDuration", [0, None, 3, 6]), 3.0)

    def test_undeterminable(self):
        cases = {"empty": {}, "one row": stream(["sumDuration"], [[0]]),
                 "one usable row": stream(["sumDuration"], [[0], [None]]),
                 "no clock": stream(["directSpeed"], [[1], [2]]),
                 "short row": stream(["directSpeed", "sumDuration"], [[1], [2]])}
        for name, details in cases.items():
            with self.subTest(name):
                self.assertIsNone(g._stream_sample_spacing(details))


class FutureDateRejection(unittest.TestCase):
    def rejected(self, status, body):
        response = requests.Response()
        response.status_code = status
        response._content = body
        return g.is_future_date_rejection(requests.HTTPError(response=response))

    def test_only_a_400_that_says_future(self):
        self.assertTrue(self.rejected(400, b'{"error": "Date is in the Future."}'))
        self.assertFalse(self.rejected(400, b'{"error": "Date is required."}'))
        self.assertFalse(self.rejected(400, b'{}'))
        self.assertFalse(self.rejected(500, b'{"error": "future"}'))

    def test_unreadable_replies(self):
        self.assertFalse(self.rejected(400, b"<html>future</html>"))
        self.assertFalse(self.rejected(400, b'["future"]'))
        self.assertFalse(g.is_future_date_rejection(requests.HTTPError()))


class FetchLaps(unittest.TestCase):
    def test_maps_fields(self):
        client = FakeClient(splits={"lapDTOs": [{
            "lapIndex": 1, "intensityType": "ACTIVE", "distance": 400.5, "duration": 90.2, "movingDuration": 88.1,
            "averageSpeed": 4.4, "maxSpeed": 6.1, "averageHR": 160.0, "maxHR": 175.6,
            "startTimeGMT": "2026-03-09T20:00:00.0"}, {"lapIndex": 2}]})
        laps = g.fetch_laps(client, 123)
        self.assertEqual(client.asked, [123])
        self.assertEqual(laps[0], {
            "lapIndex": 1, "intensityType": "ACTIVE", "distanceM": 400.5, "durationSeconds": 90.2,
            "movingDurationSeconds": 88.1, "avgSpeedMps": 4.4, "maxSpeedMps": 6.1, "avgHeartRate": 160,
            "maxHeartRate": 176, "startTimeGmt": "2026-03-09T20:00:00.0"})
        self.assertEqual({k for k, v in laps[1].items() if v is not None}, {"lapIndex"})

    def test_no_laps(self):
        for splits in (None, {}, {"lapDTOs": None}):
            with self.subTest(splits=splits):
                self.assertEqual(g.fetch_laps(FakeClient(splits=splits), 123), [])


class FetchTrack(unittest.TestCase):
    KEYS = ["directSpeed", "directLatitude", "directLongitude", "directTimestamp"]

    def rows(self, n):
        return [[1.234, 10.12345678 + i, 20.0, T0 + i * 1000] for i in range(n)]

    def fetch(self, keys, rows):
        return g.fetch_track(FakeClient(details=stream(keys, rows)), 123)

    def test_projects_samples(self):
        track = self.fetch(self.KEYS, self.rows(10))
        self.assertEqual((track["startEpochMs"], track["sampleCount"], track["medianSpacingSec"]), (T0, 10, 1.0))
        samples = track["samples"]
        self.assertEqual(samples["t"], list(range(10)))
        self.assertEqual((samples["lat"][0], samples["lon"][0], samples["spd"][0]), (10.123457, 20.0, 1.23))
        self.assertNotIn("hr", samples)

    def test_rows_without_a_position_or_time_are_dropped(self):
        rows = self.rows(14)
        rows[0][1] = rows[3][2] = rows[5][3] = rows[7] = None
        samples = self.fetch(self.KEYS, rows)["samples"]
        # t counts from the first row kept, not the first row sent.
        self.assertEqual(samples["t"], [0, 1, 3, 5, 7, 8, 9, 10, 11, 12])
        self.assertEqual({len(v) for v in samples.values()}, {10})

    def test_missing_speed_is_zero(self):
        rows = self.rows(10)
        rows[2][0] = None
        self.assertEqual(self.fetch(self.KEYS, rows)["samples"]["spd"][2], 0.0)

    def test_heart_rate_keeps_its_gaps(self):
        rows = [r + [150.6] for r in self.rows(10)]
        rows[4][4] = None
        hr = self.fetch(self.KEYS + ["directHeartRate"], rows)["samples"]["hr"]
        self.assertEqual(hr, [151] * 4 + [None] + [151] * 5)

    def test_heart_rate_column_with_no_readings_is_left_out(self):
        track = self.fetch(self.KEYS + ["directHeartRate"], [r + [None] for r in self.rows(10)])
        self.assertNotIn("hr", track["samples"])

    def test_no_usable_stream(self):
        dropped = self.rows(10)
        dropped[0][1] = None
        cases = {"nine rows": (self.KEYS, self.rows(9)), "nine left after dropping": (self.KEYS, dropped),
                 "no speed": (self.KEYS[1:], [r[1:] for r in self.rows(10)]), "nothing": ([], [])}
        for name, (keys, rows) in cases.items():
            with self.subTest(name):
                self.assertIsNone(self.fetch(keys, rows))


class FetchHeartRateStream(unittest.TestCase):
    KEYS = ["directHeartRate", "directTimestamp"]

    def fetch(self, keys, rows):
        return g.fetch_hr_stream(FakeClient(details=stream(keys, rows)), 123)

    def test_irregular_times_survive(self):
        seconds = [0, 2, 4, 21, 22, 24, 26, 28, 30, 47]
        out = self.fetch(self.KEYS, [[100.6, T0 + s * 1000] for s in seconds])
        self.assertEqual(out, {"startEpochMs": T0, "t": seconds, "hr": [101] * 10})

    def test_rows_without_a_reading_are_dropped(self):
        rows = [[100, T0 + i * 1000] for i in range(13)]
        rows[0][0] = rows[4][1] = rows[6] = None
        out = self.fetch(self.KEYS, rows)
        self.assertEqual(out["startEpochMs"], T0 + 1000)
        self.assertEqual(out["t"], [0, 1, 2, 4, 6, 7, 8, 9, 10, 11])
        self.assertEqual(len(out["hr"]), 10)

    def test_no_usable_stream(self):
        rows = [[100, T0 + i * 1000] for i in range(10)]
        cases = {"nine readings": (self.KEYS, rows[:9]), "no clock": (["directHeartRate"], rows),
                 "no heart rate": (["directSpeed", "directTimestamp"], rows)}
        for name, (keys, data) in cases.items():
            with self.subTest(name):
                self.assertIsNone(self.fetch(keys, data))


class SyncRun(unittest.TestCase):
    """cmd_sync over three Ultimate activities, with Callahan's replies faked."""

    def run_sync(self, activities=None, reply=None, **client):
        posted, puts = [], []
        fake = mock.Mock(**client)
        fake.get_activity_splits.return_value = client.get("splits", {})
        activities = activities or [
            {"activityId": i, "activityType": {"typeKey": "ultimate_disc"}, "startTimeLocal": f"{DAY} 10:00:00"} for i in (1, 2, 3)]

        def request(method, _base, path, token, payload):
            if method == "POST":
                posted.append(payload["garminActivityId"])
                return (reply or {"id": 10, "lapCount": 0, "trackSampleCount": 0}), token
            puts.append(path)
            return {}, token

        with mock.patch.object(g, "callahan_token", return_value="t"), \
                mock.patch.object(g, "callahan_request", side_effect=request), \
                mock.patch.object(g, "fetch_recent_activities", return_value=activities), \
                mock.patch.object(g, "log") as log:
            g.cmd_sync(fake, 14, False, "http://callahan")
        return posted, puts, fake, " ".join(str(c) for c in log.call_args_list)

    def test_one_failing_activity_does_not_end_the_run(self):
        broken = {
            "get_activity_splits.side_effect": g.GarminConnectConnectionError("down"),
            "get_activity_details.return_value": None,
            "download_activity.side_effect": g.GarminConnectConnectionError("not found"),
        }
        posted, _, _, _ = self.run_sync(**broken)
        self.assertEqual(posted, ["1", "2", "3"])

    def test_strength_heart_rate_failure_does_not_end_the_run(self):
        gym = [{"activityId": i, "activityType": {"typeKey": g.STRENGTH_TYPE_KEYS and sorted(g.STRENGTH_TYPE_KEYS)[0]},
                "startTimeLocal": f"{DAY} 10:00:00", "startTimeGMT": f"{DAY} 00:00:00"} for i in (1, 2)]
        posted, _, _, _ = self.run_sync(gym, {"matched": True, "workoutSessionId": 4},
                                        **{"get_activity_details.side_effect": g.GarminConnectConnectionError("down")})
        self.assertEqual(posted, ["1", "2"])

    def test_deleted_activity_is_left_alone(self):
        posted, puts, client, _ = self.run_sync(reply={"deleted": True})
        self.assertEqual(posted, ["1", "2", "3"])
        self.assertEqual(puts, [])
        client.get_activity_splits.assert_not_called()

    def test_deleted_workout_is_not_reported_as_needing_review(self):
        gym = [{"activityId": 1, "activityType": {"typeKey": sorted(g.STRENGTH_TYPE_KEYS)[0]},
                "startTimeLocal": f"{DAY} 10:00:00", "startTimeGMT": f"{DAY} 00:00:00"}]
        _, _, _, log = self.run_sync(gym, {"matched": False, "workoutSessionId": None, "pendingId": None})
        self.assertNotIn("manual review", log)


class WellnessWithAFailedCall(unittest.TestCase):
    """The PUT replaces the whole day, so a failed call must not send nulls."""

    def run_wellness(self, **client):
        fake = mock.Mock(**{f"{name}.return_value": {} for name in
                            ("get_sleep_data", "get_hrv_data", "get_stats", "get_training_status")},
                         **{"get_training_readiness.return_value": []}, **client)
        with mock.patch.object(g, "callahan_token", return_value="t"), \
                mock.patch.object(g, "put_wellness", return_value=({}, "t")) as put, \
                mock.patch.object(g, "cmd_sync_weights"), mock.patch.object(g.time, "sleep"), \
                mock.patch.object(g, "wellness_date_range", return_value=[date(2026, 3, 9), date(2026, 3, 10)]):
            g.cmd_sync_wellness(fake, 2, None, False, "http://callahan")
        return [c.args[2]["date"] for c in put.call_args_list]

    def test_the_day_is_skipped_and_the_next_one_still_syncs(self):
        self.assertEqual(self.run_wellness(**{"get_sleep_data.side_effect": [RuntimeError("down"), {}]}), [DAY])

    def test_a_day_with_nothing_to_report_is_still_sent(self):
        self.assertEqual(self.run_wellness(), [OTHER_DAY, DAY])


if __name__ == "__main__":
    unittest.main()
