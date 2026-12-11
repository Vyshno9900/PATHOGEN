"""Run a local client and the Python workflow server together."""
import argparse
import json
from pathlib import Path
import os
import shutil
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

root = Path(__file__).resolve().parent
python = root / "python_backend" / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
node = shutil.which("node")
backend_health_url = "http://127.0.0.1:8000/health"


def process_specs(target):
    if not node or not python.is_file():
        sys.exit("Install Node and the Python backend environment described in README.md.")

    backend = [str(python), "-m", "uvicorn", "python_backend.app:app", "--host", "127.0.0.1", "--port", "8000"]
    if target == "web":
        client = [node, str(root / "node_modules" / "vite" / "bin" / "vite.js"), "--host", "127.0.0.1", "--port", "5173", "--strictPort"]
        client_cwd = root / "web"
    else:
        client = [node, str(root / "node_modules" / "expo" / "bin" / "cli"), "start", "--port", "8081"]
        client_cwd = root / "mobile"
    return [(backend, root), (client, client_cwd)]


def backend_is_available():
    try:
        with urlopen(backend_health_url, timeout=1) as response:
            health = json.loads(response.read())
    except HTTPError as exc:
        raise RuntimeError(f"Port 8000 is occupied, but its health endpoint returned HTTP {exc.code}.") from exc
    except URLError as exc:
        reason = exc.reason
        if isinstance(reason, (ConnectionRefusedError, ConnectionResetError)) or getattr(reason, "winerror", None) in (10054, 10061):
            return False
        raise RuntimeError(f"Could not verify the workflow API at {backend_health_url}: {reason}") from exc
    except (TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise RuntimeError(f"Could not verify the workflow API at {backend_health_url}: {exc}") from exc

    if not (
        isinstance(health, dict)
        and health.get("status") == "ready"
        and isinstance(health.get("workflow"), str)
        and health["workflow"].startswith("Python sequence QC")
        and isinstance(health.get("maxSequenceLength"), int)
        and isinstance(health.get("maxBatchRecords"), int)
    ):
        raise RuntimeError("Port 8000 is occupied by a service that is not the Pathogen workflow API.")
    return True


def start_backend(command, processes):
    if backend_is_available():
        print("Reusing the running Pathogen workflow API at http://127.0.0.1:8000.", flush=True)
        return

    process = subprocess.Popen(command, cwd=root)
    processes.append(process)
    deadline = time.monotonic() + 30
    while True:
        if backend_is_available():
            return
        if process.poll() is not None:
            if backend_is_available():
                return
            raise RuntimeError(f"The workflow API exited during startup (exit code {process.returncode}).")
        if time.monotonic() >= deadline:
            raise RuntimeError("The workflow API did not become ready within 30 seconds.")
        time.sleep(0.5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", nargs="?", choices=("web", "mobile"), default="web")
    target = parser.parse_args().target
    specs = process_specs(target)

    processes = []
    try:
        backend, client = specs
        start_backend(backend, processes)
        processes.append(subprocess.Popen(client[0], cwd=client[1]))
        while all(process.poll() is None for process in processes):
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    except RuntimeError as exc:
        sys.exit(str(exc))
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
        for process in processes:
            process.wait()


if __name__ == "__main__":
    main()
