"""Test settings, applied before the app is imported."""
import os
import sys
import tempfile
from pathlib import Path

os.environ["DATABASE_PATH"] = str(Path(tempfile.mkdtemp(prefix="docsmith_test_")) / "test.db")
os.environ.setdefault("RATE_LIMIT_PER_MIN", "0")
os.environ.setdefault("ANON_DAILY_TASKS", "100000")   # the tool tests make many anonymous calls
os.environ.setdefault("ANON_MAX_MB", "100")
os.environ.pop("STRIPE_SECRET_KEY", None)

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
