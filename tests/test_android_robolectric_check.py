"""Check CI dependency preparation without network access or the Android SDK."""
from contextlib import redirect_stdout
import hashlib
import importlib.util
import io
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[1]


def tool(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'tools' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fetch = tool('fetch-robolectric')
summary = tool('android-test-summary')


class RobolectricChecks(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.jar = self.root / 'android-all-instrumented-test.jar'
        self.digest = hashlib.sha512(b'correct').hexdigest()
        self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(patch.object(fetch.time, 'sleep'))

    def test_rate_limit_falls_back_and_next_run_uses_verified_cache(self):
        limited = HTTPError('repository', 429, 'Too Many Requests', {}, None)
        with patch.object(fetch, 'urlopen', side_effect=[limited, io.BytesIO(b'correct')]) as open_url:
            fetch.prepare(self.root, 'test', self.digest)
            fetch.prepare(self.root, 'test', self.digest)
        self.assertEqual(open_url.call_count, 2)
        for call, repo in zip(open_url.call_args_list, fetch.REPOSITORIES):
            self.assertTrue(call.args[0].startswith(repo + '/'))
        self.assertEqual(self.jar.read_bytes(), b'correct')

    def test_bad_cache_is_replaced_only_by_verified_download(self):
        self.jar.write_bytes(b'broken')
        with patch.object(fetch, 'urlopen', side_effect=[io.BytesIO(b'partial'), io.BytesIO(b'correct')]):
            fetch.prepare(self.root, 'test', self.digest)
        self.assertEqual(self.jar.read_bytes(), b'correct')

    def test_all_invalid_downloads_stop_the_build(self):
        with patch.object(fetch, 'urlopen', side_effect=lambda *a, **kw: io.BytesIO(b'bad')):
            with self.assertRaisesRegex(RuntimeError, 'Could not verify'):
                fetch.prepare(self.root, 'test', self.digest)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_junit_summary_reports_nested_http_error(self):
        reports = self.root / 'android/app/build/test-results/testDebugUnitTest'
        reports.mkdir(parents=True)
        (reports / 'TEST-fixture.xml').write_text(
            '<testsuite><testcase name="fixture"><failure>AssertionError\n' + 'stack\n' * 40 +
            'Caused by: java.io.IOException: HTTP 429 for URL: https://example.org/a?key=private'
            '</failure></testcase></testsuite>', encoding='utf-8')
        with redirect_stdout(io.StringIO()) as output:
            summary.summarize(self.root)
        self.assertIn('HTTP 429', output.getvalue())
        self.assertNotIn('private', output.getvalue())
