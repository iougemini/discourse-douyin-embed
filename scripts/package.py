"""Build the Discourse installer and development archive using explicit lists."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
DIST.mkdir(exist_ok=True)
VERSION = json.loads((ROOT / 'about.json').read_text(encoding='utf-8'))['theme_version']
NAME = f'discourse-douyin-embed-{VERSION}'
THEME = [
    'about.json', 'settings.yml', 'common/common.scss',
    'locales/en.yml', 'locales/zh_CN.yml',
    'javascripts/discourse/api-initializers/douyin-embed.js',
]
SOURCE = THEME + [
    'README.md', '.gitignore', 'package.json', 'package-lock.json',
    'worker/wrangler.toml', 'worker/worker.js', 'scripts/package.py',
    'tests/component.test.mjs', 'tests/worker.test.mjs',
]


def pack(filename, files, prefix=''):
    output = DIST / filename
    with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
        for file in files:
            archive.write(ROOT / file, prefix + file)
    with ZipFile(output) as archive:
        assert archive.testzip() is None
        assert archive.namelist() == [prefix + file for file in files]
        for file in files:
            assert archive.read(prefix + file) == (ROOT / file).read_bytes()
    print(filename, len(files), 'files', output.stat().st_size, 'bytes',
          hashlib.sha256(output.read_bytes()).hexdigest())


pack(NAME + '.zip', THEME)
pack(NAME + '-source.zip', SOURCE, 'discourse-douyin-embed/')
