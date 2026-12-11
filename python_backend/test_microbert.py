import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from python_backend.app import run_microbert


class MicrobeRTConfigurationTests(unittest.TestCase):
    def test_missing_model_is_reported_as_not_configured(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with (
                patch("python_backend.app.MICROBERT_ROOT", root / "source"),
                patch("python_backend.app.MICROBERT_MODEL_DIR", root / "model"),
            ):
                result = asyncio.run(run_microbert("ACGT", "sequence_1"))

        self.assertEqual(result["status"], "not_configured")


if __name__ == "__main__":
    unittest.main()
