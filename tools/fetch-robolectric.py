"""Prepare Robolectric's instrumented Android runtimes before starting JVM tests."""
import hashlib
from http.client import HTTPException
from pathlib import Path
import time
from urllib.request import urlopen

CACHE = Path(__file__).resolve().parents[1] / 'test-results' / 'robolectric'
# Robolectric 4.14.1, @Config(sdk=34/35). Digests from Maven Central.
RUNTIMES = {
    '14-robolectric-10818077-i7': '7cdc0b1306e7865f1acd25a363073149654caee5b8e278c5ae37ff4724185724eff39f0b0111800b521e640bb28698d9d2e655134a801569a0f07470e7b5f455',
    '15-robolectric-12650502-i7': '87bdd0341838f5f630e1ff412ab29cb2f06e0f8cb7751f14679d11b4ee6084873001f8f6a8581ae6e139fa7c9a654b632412827430f984ebecc3c2588674f7e7',
}
REPOSITORIES = (
    'https://repo.maven.apache.org/maven2',
    'https://maven-central.storage-download.googleapis.com/maven2',
)


def valid(path, expected):
    if not path.is_file():
        return False
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha512').hexdigest() == expected


def prepare(directory, version, expected):
    name = f'android-all-instrumented-{version}.jar'
    target = directory / name
    if valid(target, expected):
        print('Verified cached', name, flush=True)
        return
    partial = target.with_suffix('.jar.part')
    for attempt in range(4):
        repo = REPOSITORIES[attempt % len(REPOSITORIES)]
        url = f'{repo}/org/robolectric/android-all-instrumented/{version}/{name}'
        try:
            print(f'Fetching {url} (attempt {attempt+1}/4)', flush=True)
            with urlopen(url, timeout=60) as response, partial.open('wb') as output:
                while block := response.read(1024 * 1024):
                    output.write(block)
            if not valid(partial, expected):
                raise ValueError('SHA512 mismatch')
            partial.replace(target)
            print('Verified', name, flush=True)
            return
        except (OSError, HTTPException, ValueError) as error:
            print(f'{name} from {repo}: {error}', flush=True)
            if attempt == 3:
                raise RuntimeError(f'Could not verify {name} from either repository') from error
        finally:
            partial.unlink(missing_ok=True)
        time.sleep(2 ** (attempt + 1))


if __name__ == '__main__':
    CACHE.mkdir(parents=True, exist_ok=True)
    for runtime, digest in RUNTIMES.items():
        prepare(CACHE, runtime, digest)
