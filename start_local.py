"""Run a local client and the Python workflow server together."""
import argparse
from pathlib import Path
import os
import shutil
import subprocess
import sys
import time

root = Path(__file__).resolve().parent
python = root / "python_backend" / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
node = shutil.which("node")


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", nargs="?", choices=("web", "mobile"), default="web")
    target = parser.parse_args().target
    specs = process_specs(target)

    processes = []
    try:
        for command, cwd in specs:
            processes.append(subprocess.Popen(command, cwd=cwd))
        while all(process.poll() is None for process in processes):
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
        for process in processes:
            process.wait()


if __name__ == "__main__":
    main()
