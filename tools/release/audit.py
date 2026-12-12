"""Audit public dependencies using only the two package manifests."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from common import ROOT, WEB, clean_env, dependencies, digest, now, save


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    out = parser.parse_args().output.resolve()
    out.mkdir(parents=True)
    with TemporaryDirectory(dir=out) as tmp:
        src = Path(tmp)
        env = clean_env(src / 'home')
        web = src / WEB
        web.mkdir(parents=True)
        for name in ('package.json', 'package-lock.json'):
            (web / name).write_bytes((ROOT / WEB / name).read_bytes())
        packages = dependencies(src)
        save(out / 'packages.json', packages)
        cmd = ['npm', 'audit', '--package-lock-only', '--ignore-scripts', '--json']
        info = dict(start=now(), command=cmd, registry=env['NPM_CONFIG_REGISTRY'],
                    npm=subprocess.check_output(['npm', '-v'], cwd=web, env=env, text=True).strip(),
                    lock_sha256=digest((web / 'package-lock.json').read_bytes()),
                    packages_sha256=digest((out / 'packages.json').read_bytes()))
        result = subprocess.run(cmd, cwd=web, env=env, capture_output=True)
        (out / 'audit.json').write_bytes(result.stdout)
        (out / 'audit.stderr.log').write_bytes(result.stderr)
        try:
            counts = json.loads(result.stdout)['metadata']['vulnerabilities']
            status = 'FAIL' if counts['total'] else ('PASS' if result.returncode == 0 else 'BLOCKED')
        except (KeyError, ValueError, TypeError):
            status = 'BLOCKED'
        info.update(end=now(), exit=result.returncode, status=status)
        save(out / 'audit-info.json', info)
        print(status, out)
        return int(status != 'PASS')


if __name__ == '__main__':
    raise SystemExit(main())
