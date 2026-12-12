"""Read public v0.1.0 metadata and assets and rebuild the pinned local Git object."""
import argparse
import io
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from common import HTML, build, clean_env, digest, git, now, require, save

REV = 'ddcbd75a68aef9519fa0681788bb233b4ea3e520'
TAG = 'v0.1.0'
API = 'https://api.github.com/repos/agang0311/slh-wallet/'
URL = 'https://github.com/agang0311/slh-wallet/releases/download/v0.1.0/'
SUMS = 'SHA256SUMS.txt'
ZIP = 'slh-wallet-tn10.zip'


def fetch(url):
    print(now(), 'GET', url, flush=True)
    return subprocess.check_output(['curl', '-q', '--fail', '--silent', '--show-error',
                                    '--location', '--proto', '=https', '--max-time', '90',
                                    '--retry', '2', '--max-filesize', '10000000', url])


def review(out, tmp):
    original = git('show', f'{REV}:slh-wallet/{SUMS}')
    (out / 'repository-SHA256SUMS.txt').write_bytes(original)
    require(git('rev-parse', TAG + '^{}').decode().strip() == REV, 'local tag mismatch')
    release = json.loads(fetch(API + 'releases/tags/' + TAG))
    ref = json.loads(fetch(API + 'git/ref/tags/' + TAG))['object']
    tag = json.loads(fetch(API + 'git/tags/' + ref['sha']))
    assets = {a['name']: {k: a[k] for k in ('id', 'size', 'digest', 'updated_at', 'browser_download_url')}
              for a in release['assets']}
    metadata = {k: release[k] for k in ('id', 'html_url', 'tag_name', 'published_at', 'draft', 'prerelease')}
    metadata.update(observed=now(), ref=ref, target=tag['object'], tag_signature=tag['verification']['reason'],
                    assets=assets)
    save(out / 'release.json', metadata)
    require(tag['object']['sha'] == REV and release['tag_name'] == TAG, 'public revision mismatch')
    require(set(assets) == {*HTML, SUMS, ZIP} and len(release['assets']) == 5, 'asset list changed')
    downloads = {}
    for name in [SUMS, *HTML, ZIP]:
        entry = assets[name]
        require(entry['browser_download_url'] == URL + name, 'unexpected asset URL')
        data = fetch(URL + name)
        downloads[name] = data
        print(digest(data), len(data), name, flush=True)
        require(len(data) == entry['size'] and 'sha256:' + digest(data) == entry['digest'], name)
    save(out / 'download-sha256.json', {k: digest(v) for k, v in downloads.items()})
    (out / 'download-SHA256SUMS.txt').write_bytes(downloads[SUMS])
    require(downloads[SUMS] == original == ''.join(
        f'{digest(downloads[n])}  {n}\n' for n in HTML).encode(), 'download checksum mismatch')

    src = tmp / 'source'
    src.mkdir()
    subprocess.run(['tar', '-x', '-C', src], input=git('archive', '--format=tar', REV), check=True)
    print(now(), 'Building git archive', REV, flush=True)
    built = build(src, clean_env(tmp / 'home'), out / 'build.log')
    require((built / SUMS).read_bytes() == original, 'rebuilt manifest mismatch')
    for name in HTML:
        require((built / name).read_bytes() == downloads[name], f'rebuild mismatch {name}')
    print('PASS all three HTML rebuilds match downloads and both preserved manifests', flush=True)
    members = {n: (built / n).read_bytes() for n in [*HTML, SUMS, *(n + '.sha256' for n in HTML)]}
    members.update({n: (src / n).read_bytes() for n in ['README.md', 'SECURITY.md', 'CHANGELOG.md',
                    'slh-wallet/web/README.md', 'base/licenses/rusty-kaspa-ISC.txt',
                    'docs/BUILD.md', 'docs/PROTOCOL.md', 'docs/TN10.md', 'docs/VAULT.md']})
    members['USER-GUIDE.md'] = members['slh-wallet/web/README.md']
    members['slh-wallet/' + SUMS] = original
    with ZipFile(io.BytesIO(downloads[ZIP])) as archive:
        require(sorted(archive.namelist()) == sorted(members), 'ZIP member list changed')
        results = {}
        for item in archive.infolist():
            require(item.file_size <= 2_000_000, 'oversized ZIP member')
            data = archive.read(item)
            results[item.filename] = dict(sha256=digest(data), matches=data == members[item.filename])
        save(out / 'zip-members.json', results)
        require(all(r['matches'] for r in results.values()), 'ZIP content mismatch')
    print(now(), 'PASS', len(results), 'ZIP members checked against source, checksums and rebuild')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    output = parser.parse_args().output.resolve()
    output.mkdir(parents=True)
    with TemporaryDirectory(dir=output) as work:
        review(output, Path(work))
