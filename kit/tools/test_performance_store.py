#!/usr/bin/env python3
"""Check the direct Git tree and archive inputs used by the PERFORMANCE Store build."""

import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile


ROOT = Path(__file__).resolve().parents[2]
REF = sys.argv[1] if len(sys.argv) > 1 else 'HEAD'


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


repo = json.loads(git('show', f'{REF}:mgu-repo.json'))
app = json.loads(git('show', f'{REF}:apps/performance/app.json'))
build = repo['apps']['build']
paths = ['apps/performance', *build['shared'], build['python']]
source = git('ls-tree', '-r', '--name-only', REF, '--', *paths).decode().splitlines()
for name in source:
    if name.startswith('apps/performance/'):
        rel = name.removeprefix('apps/performance/')
        assert not rel.startswith(('assets/', 'designs/')) and not rel.endswith('.pack'), name
    assert not name.startswith(app['assetSource'] + '/'), name

for item in app['storePacks']:
    name = f'{app["assetSource"]}/{item["file"]}'
    assert hashlib.sha256(git('show', f'{REF}:{name}')).hexdigest() == item['sha256'], name

# The fallback fetches the whole archive. The moved artwork must be excluded there too.
archive = git('archive', '--format=tar.gz', REF)
assert len(archive) < 64 * 1024 * 1024, len(archive)
with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as files:
    assert not any(member.name == app['assetSource'] or member.name.startswith(app['assetSource'] + '/')
                   for member in files)
print('PERFORMANCE Store: direct source omits artwork, packs match SHA-256, '
      f'source archive is {len(archive)} bytes')
