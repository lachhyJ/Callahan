#!/usr/bin/env python3
"""Every file that ends up holding the watch token is readable by its owner only.

Runs a copy of the build in a temp folder with a dummy token, a stand-in compiler
and a stand-in home, so no login, SDK or real token file is involved.

    python3 -m unittest test_token_file_modes      # from this directory
"""
import os
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

# Writes the outputs that carry the token, truncating any that exist, as monkeyc does.
COMPILER = """#!/usr/bin/env bash
set -e
mkdir -p bin/internal-mir
cat source/GeneratedAuthToken.mc > bin/Callahan.prg
cat source/GeneratedAuthToken.mc > bin/internal-mir/GeneratedAuthToken.mir
"""


def script(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(0o755)


class TokenFileModes(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.repo = root / "repo"
        self.addCleanup(os.umask, os.umask(0o022))

        self.scripts = self.repo / "scripts/garmin-watch-token"
        self.app = self.repo / "watch-app"
        self.home = root / "home"
        (self.app / "source").mkdir(parents=True)
        self.scripts.mkdir(parents=True)
        for name in ("bake-and-build.sh", "_bake_token.py"):
            shutil.copy(HERE / name, self.scripts)
        script(self.scripts / "_fetch-token.sh", "echo dummy-token\n")
        sdk = root / "sdk"
        script(sdk / "bin/monkeyc", COMPILER)
        config = self.home / "Library/Application Support/Garmin/ConnectIQ"
        config.mkdir(parents=True)
        (config / "current-sdk.cfg").write_text(str(sdk))
        # The build stamps itself with the last commit.
        self.run_in_repo("git", "init", "-q")
        self.run_in_repo("git", "-c", "user.name=t", "-c", "user.email=t@example.com",
                         "commit", "-q", "--allow-empty", "-m", "x")

        self.outputs = [
            self.app / "source/GeneratedAuthToken.mc",
            self.app / "bin/Callahan.prg",
            self.app / "bin/internal-mir/GeneratedAuthToken.mir",
            self.home / "Desktop/Copy to watch/Callahan.prg",
        ]

    def run_in_repo(self, *command):
        subprocess.run(
            command, cwd=self.repo, check=True, capture_output=True,
            env={"PATH": os.environ["PATH"], "HOME": str(self.home)},
        )

    def build(self):
        self.run_in_repo("bash", str(self.scripts / "bake-and-build.sh"))

    def check(self):
        for path in self.outputs:
            with self.subTest(path.name, folder=path.parent.name):
                self.assertIn("dummy-token", path.read_text())
                self.assertEqual(oct(stat.S_IMODE(path.stat().st_mode)), "0o600")

    def test_a_first_build(self):
        self.build()
        self.check()

    def test_a_build_over_files_everyone_could_read(self):
        for path in self.outputs:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("old")
            path.chmod(0o644)
        self.build()
        self.check()


if __name__ == "__main__":
    unittest.main()
