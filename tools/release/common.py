"""Shared clean build operations. Run from a trusted source tree with python3 -B."""
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import platform
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
WEB = Path('slh-wallet/web')
HTML = ('slh-wallet-cold.html', 'slh-wallet-hot.html', 'slh-wallet.html')


def now():
    return datetime.now(timezone.utc).isoformat()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return sha256(data).hexdigest()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def save(path, obj):
    path.write_text(json.dumps(obj, indent=2, sort_keys=True) + '\n', encoding='utf8')


def clean_env(home):
    home.mkdir(mode=0o700)
    # An empty HOME also gives each install its own npm cache. Do not inherit
    # registry tokens, npmrc, NODE_PATH, NODE_OPTIONS or ESBUILD_BINARY_PATH.
    return dict(PATH=os.environ['PATH'], HOME=str(home), TMPDIR=str(home),
                LC_ALL='C.UTF-8', TZ='UTC', PYTHONDONTWRITEBYTECODE='1',
                NPM_CONFIG_USERCONFIG=os.devnull, NPM_CONFIG_GLOBALCONFIG=str(home / 'empty'),
                NPM_CONFIG_REGISTRY='https://registry.npmjs.org/', NPM_CONFIG_UPDATE_NOTIFIER='false')


def run(command, cwd, env, log, *, check=True):
    with log.open('a', encoding='utf8') as stream:
        print(now(), '$', shlex.join(command), file=stream, flush=True)
        proc = subprocess.run(command, cwd=cwd, env=env, stdout=stream, stderr=subprocess.STDOUT)
        print(now(), 'exit', proc.returncode, file=stream)
    if check and proc.returncode:
        raise RuntimeError(f'{command[0]} failed, see {log}')
    return proc.returncode


def dependencies(src):
    lock = json.loads((src / WEB / 'package-lock.json').read_bytes())
    packages = {k: v for k, v in lock['packages'].items() if k}
    for k, pkg in packages.items():
        require(pkg['resolved'].startswith('https://registry.npmjs.org/') and
                pkg['integrity'].startswith('sha512-'), f'unexpected lock entry {k}')
    return packages


def build(src, env, log):
    require(not (src / WEB / 'node_modules').exists(), 'expected a clean source copy')
    dependencies(src)
    with log.open('w', encoding='utf8') as stream:
        print(now(), platform.system(), platform.machine(), sys.version, file=stream)
    for cmd in (['node', '--version'], ['npm', '--version'], ['python3', '--version'],
                ['npm', 'ci', '--prefix', str(WEB), '--ignore-scripts', '--no-audit', '--no-fund'],
                ['npm', 'ls', '--prefix', str(WEB), '--all', '--json'],
                ['npm', 'test', '--prefix', str(WEB)], ['npm', 'run', '--prefix', str(WEB), 'build']):
        run(cmd, src, env, log)
    out = src / 'slh-wallet'
    lines = []
    for name in HTML:
        line = f'{digest((out / name).read_bytes())}  {name}\n'.encode()
        require((out / (name + '.sha256')).read_bytes() == line, f'bad sidecar {name}')
        lines.append(line)
    require((out / 'SHA256SUMS.txt').read_bytes() == b''.join(lines), 'bad HTML manifest')
    return out
