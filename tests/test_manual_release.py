import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'deploy.sh'
SHA = 'a' * 40


class ManualReleaseTest(unittest.TestCase):
    def run_release(self, release_status=0, push_status=0, options=()):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fake_git = root / 'git'
            fake_git.write_text('''#!/usr/bin/env python3
import os, pathlib, sys
args = sys.argv[1:]
with open(os.environ['TRACE'], 'a') as log: log.write('git ' + ' '.join(args) + '\\n')
if args[:2] == ['rev-parse', '--show-toplevel']: print(os.environ['FAKE_ROOT'])
elif 'remote' in args and 'get-url' in args: print('git@github.com:Anandha-scraper/WADE.git')
elif 'ls-remote' in args:
    print('a' * 40 + '\\trefs/heads/main')
    print('b' * 40 + '\\trefs/heads/deploy-backend')
elif args and args[0] == 'clone':
    repo = pathlib.Path(args[-1]); (repo / 'scripts').mkdir(parents=True)
    (repo / 'scripts/run-release.sh').write_text('printf "release %s %s\\\\n" "$1" "$GITHUB_SHA" >> "$TRACE"\\nexit "$RELEASE_STATUS"\\n')
elif 'rev-parse' in args: print('a' * 40)
elif 'push' in args: sys.exit(int(os.environ['PUSH_STATUS']))
''')
            fake_git.chmod(0o755)
            env = os.environ | {'PATH': str(root) + os.pathsep + os.environ['PATH'],
                                'TRACE': str(root / 'trace'), 'FAKE_ROOT': str(root),
                                'RELEASE_STATUS': str(release_status), 'PUSH_STATUS': str(push_status)}
            result = subprocess.run(['bash', str(SCRIPT), 'backend', *options], cwd=root, env=env,
                                    text=True, capture_output=True)
            return result, (root / 'trace').read_text()

    def test_success_records_the_frozen_commit_after_release(self):
        result, trace = self.run_release()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('release backend ' + SHA, trace)
        self.assertIn('push origin ' + SHA + ':refs/heads/deploy-backend', trace)
        self.assertLess(trace.index('release backend'), trace.index('push origin ' + SHA))

    def test_failed_release_never_moves_branch(self):
        result, trace = self.run_release(release_status=1)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('push origin ' + SHA, trace)

    def test_failed_push_explains_production_already_succeeded(self):
        result, trace = self.run_release(push_status=1)
        self.assertEqual(result.returncode, 3)
        self.assertIn('succeeded, but deploy-backend was NOT updated', result.stderr)
        self.assertIn('release backend ' + SHA, trace)

    def test_inspection_reads_git_without_starting_a_release(self):
        result, trace = self.run_release(options=('--inspect',))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('GitHub main ' + SHA, result.stdout)
        self.assertIn('deploy-backend ' + 'b' * 40, result.stdout)
        self.assertNotIn('clone', trace)
        self.assertNotIn('push origin ' + SHA, trace)

    def test_moved_main_stops_before_launch_or_branch_update(self):
        result, trace = self.run_release(options=('--expect-sha', 'b' * 40))
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('GitHub main advanced', result.stderr)
        self.assertNotIn('release backend ', trace)
        self.assertNotIn('push origin ' + SHA, trace)


if __name__ == '__main__':
    unittest.main()
