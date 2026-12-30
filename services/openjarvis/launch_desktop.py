"""Optional per-user local companion. All catalog requests stay on loopback."""
import argparse
import http.client
import json
import logging
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from http.server import HTTPServer

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import runtime

REPOS = (
    ("NOVO_OPENJARVIS_CHECKOUT", "https://github.com/open-jarvis/OpenJarvis.git", runtime.UPSTREAM),
    ("NOVO_OPENULTRON_CHECKOUT", "https://github.com/codeWithNitish01/OpenUltron.git", runtime.ULTRON),
)


def prepare_sources(cache):
    for key, origin, revision in REPOS:
        dest = cache / revision[:12]
        if not dest.exists():
            print("Preparando", origin, flush=True)
            with tempfile.TemporaryDirectory(dir=cache) as tmp:
                checkout = Path(tmp) / "src-repo"
                subprocess.run(["git", "init", "--quiet", str(checkout)], check=True)
                for args in (["sparse-checkout", "init", "--cone"],
                             ["sparse-checkout", "set", "src"],
                             ["fetch", "--depth=1", origin, revision],
                             ["checkout", "--quiet", "--detach", revision]):
                    subprocess.run(["git", "-C", str(checkout), *args], check=True)
                runtime.verify_checkout(checkout, revision)
                checkout.rename(dest)
        os.environ[key] = str(dest)


def ollama(endpoint, body=None):
    connection = http.client.HTTPConnection("127.0.0.1", 11434, timeout=6)
    try:
        connection.request("GET" if body is None else "POST", endpoint,
                           json.dumps(body) if body is not None else None,
                           {"Content-Type": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError("Ollama no respondió correctamente.")
        return json.loads(response.read(2_000_000))
    finally:
        connection.close()


def choose_model(requested=None):
    try:
        models = [m["name"] for m in ollama("/api/tags")["models"]
                  if re.fullmatch(r"[a-zA-Z0-9_./:-]{1,120}", m.get("name", ""))
                  and "cloud" not in m["name"].lower() and not m.get("remote_host")]
        if requested:
            models = [name for name in models if name == requested]
        for name in models:
            info = ollama("/api/show", {"model": name})
            if ("tools" in info.get("capabilities", []) and not info.get("remote_host")
                    and not info.get("remote_model")):
                return name
    except (OSError, ValueError, KeyError, http.client.HTTPException) as exc:
        raise SystemExit("Abre Ollama en este PC y vuelve a intentarlo.") from exc
    raise SystemExit("Necesitas un modelo local de Ollama compatible con herramientas. No se descargaron modelos.")


def serve(exe, model):
    runtime.load_upstream()
    logging.disable(logging.CRITICAL)
    token = secrets.token_urlsafe(40)
    with HTTPServer(("127.0.0.1", 8764), runtime.InferenceHandler) as server:
        server.authorization = None
        server.desktop_authorization = ("Bearer " + token).encode()
        server.model, server.engine, server.api_key = model, "ollama", None
        server.timeout = 1
        with subprocess.Popen([str(exe)], cwd=exe.parent,
                              env={**os.environ, "NOVO_OPENJARVIS_DESKTOP_TOKEN": token}) as companion:
            print("Novo con OpenJarvis y OpenUltron ·", model, flush=True)
            print("Mantén abierta esta consola mientras uses los motores locales.", flush=True)
            while companion.poll() is None:
                server.handle_request()
        print("Si Novo ya estaba abierto, sal desde la bandeja y vuelve a iniciar este archivo.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model")
    parser.add_argument("--companion", type=Path)
    parser.add_argument("--ready", action="store_true")
    args = parser.parse_args()
    local = Path(os.environ["LOCALAPPDATA"])
    exe = (args.companion or local / "Novo Companion" / "novo-companion.exe").resolve()
    if not exe.is_file() or exe.name.lower() != "novo-companion.exe":
        raise SystemExit("Instala Novo Companion. Si cambiaste la ruta, usa --companion con la ruta del ejecutable.")
    if args.ready:
        return serve(exe, args.model)
    if not shutil.which("git"):
        raise SystemExit("Necesitas Git para Windows.")
    model = choose_model(args.model)
    cache = local / "Novo" / "planners-025"
    cache.mkdir(parents=True, exist_ok=True)
    prepare_sources(cache)
    venv = cache / "python"
    python = venv / "Scripts" / "python.exe"
    if not python.is_file():
        subprocess.run([sys.executable, "-I", "-m", "venv", str(venv)], check=True)
    flag = venv / "ready"
    if not flag.exists():
        subprocess.run([str(python), "-I", "-m", "pip", "install", "--disable-pip-version-check",
                        "--only-binary=:all:", "--requirement", str(HERE / "requirements.txt")], check=True)
        flag.touch()
    subprocess.run([str(python), "-I", "-B", str(Path(__file__).resolve()), "--ready",
                    "--model", model, "--companion", str(exe)], check=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.CalledProcessError) as exc:
        raise SystemExit("No se pudo iniciar el complemento. Comprueba el puerto local 8764 y las dependencias. " + str(exc))
