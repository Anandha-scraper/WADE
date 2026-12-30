import csv
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import Mock, patch

from wade_research.checkpoint import execute, fingerprint
from wade_research.comparison import stem_corrections
from wade_research.experiment_cases import Pair, corpus_fingerprint, passage
from wade_research.local_generator import LocalGenerator
from wade_research.pipeline import Document, Verification, Verdict
from wade_research.withholding_review import FIELDS, audit, create_template


class CorpusPairTests(unittest.TestCase):
    def test_both_conditions_share_background_without_exact_or_audited_alternates(self):
        target = passage('The lab used copper wiring.')
        exact = Document('another-id', '  The lab used COPPER wiring.  ')
        alternate = passage('Copper was the material of the wiring.')
        other = passage('A temperature probe was available.')
        pair = Pair('group-1', 'Which material did they use?', ('Copper', 'Steel', 'Tin', 'Silver'),
                    'A', target, (alternate.id,))
        (present, present_docs), (withheld, withheld_docs) = pair.cases((exact, alternate, other))
        self.assertEqual(set(present_docs), {target, other})
        self.assertEqual(withheld_docs, (other,))
        self.assertEqual(present['choices'], withheld['choices'])
        self.assertNotEqual(present['case_id'], withheld['case_id'])
        self.assertIsNone(withheld['answerable'])
        with self.assertRaisesRegex(ValueError, 'outside the background'):
            pair.cases((other,))

    def test_stem_rewrites_keep_negation_and_stay_bounded(self):
        question = 'Which of the following is not used in the 35 °C trial?'
        rewrites = list(stem_corrections(question))
        self.assertEqual(len(rewrites), 2)
        self.assertEqual(len(set(rewrites)), 2)
        self.assertTrue(all('not' in rewrite and '35 °C' in rewrite for rewrite in rewrites))


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / 'test.sqlite3'
        self.cases = [{'case_id': 'present', 'question': 'stem', 'choices': ('yes', 'no', 'both', 'neither'),
                       'correct_letter': 'A', 'answerable': True}]
        self.manifest = {'run_kind': 'test_fixture', 'seed': 42, 'cases': self.cases}
        doc = Document('d', 'passage')
        self.generate = Mock(return_value='A')
        self.keyword = Mock(return_value=[doc])
        self.adapter = Mock(return_value={
            'dense': lambda _: [doc], 'keyword': self.keyword, 'rerank': lambda _, docs: docs,
            'verify': lambda *_: Verification(Verdict.SUPPORTED), 'correct_queries': lambda _: (),
            'generate': self.generate,
        })

    def run_checkpoint(self):
        return execute(self.path, self.manifest, self.cases, self.adapter)

    def test_resume_runs_only_unfinished_arms_and_keeps_interrupted_attempt(self):
        self.keyword.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.run_checkpoint()
        self.assertEqual(self.generate.call_count, 1)
        self.keyword.side_effect = None
        summary = self.run_checkpoint()
        self.assertEqual(summary['finished'], 3)
        self.assertEqual(summary['retained_from_checkpoint'], 1)
        self.assertEqual(summary['interrupted_attempts'], 1)
        self.assertEqual(self.generate.call_count, 3)
        self.assertEqual(self.run_checkpoint()['retained_from_checkpoint'], 3)
        self.assertEqual(self.generate.call_count, 3)
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute(
                "SELECT arm FROM attempts WHERE state='interrupted'").fetchone(), ('hybrid',))

    def test_model_errors_are_finished_and_changed_manifest_cannot_resume(self):
        self.keyword.side_effect = TimeoutError('private provider text')
        summary = self.run_checkpoint()
        self.assertEqual(summary['outcomes'], {'answered': 1, 'error': 2})
        self.keyword.reset_mock()
        self.run_checkpoint()
        self.keyword.assert_not_called()
        with sqlite3.connect(self.path) as db:
            error = json.loads(db.execute(
                "SELECT record FROM attempts WHERE arm='corrective' AND state='finished'").fetchone()[0])
        self.assertEqual((error['error'], error['error_stage']), ('TimeoutError', 'keyword'))
        self.assertIn('dense', error['stage_ms'])
        self.assertNotIn('private', repr(error))
        with self.assertRaisesRegex(ValueError, 'Manifest changed'):
            execute(self.path, {**self.manifest, 'seed': 43}, self.cases, self.adapter)
        with self.assertRaisesRegex(ValueError, 'case inputs'):
            execute(self.path, self.manifest, [{**self.cases[0], 'correct_letter': 'B'}], self.adapter)


class LocalGeneratorTests(unittest.TestCase):
    def test_measured_generation_checks_revision_and_keeps_usage(self):
        digest = 'f' * 64
        generator = LocalGenerator('model:tag', expected_digest=digest)
        local_models = {'models': [{'name': 'model:tag', 'digest': digest}]}
        generator._request = Mock(side_effect=[
            local_models, {'done': True, 'response': ' A ', 'prompt_eval_count': 32, 'eval_count': 1}, local_models,
        ])
        result = generator.generate_measured('question', ('One', 'Two', 'Three', 'Four'), [Document('a', 'evidence')])
        self.assertEqual((result.text, result.input_tokens, result.output_tokens), ('A', 32, 1))
        endpoints = [call.args[0] for call in generator._request.call_args_list]
        self.assertEqual(endpoints, ['/api/tags', '/api/generate', '/api/tags'])
        request = generator._request.call_args_list[1].args[1]
        self.assertEqual(request['model'], 'model:tag')
        self.assertFalse(request['stream'])
        self.assertEqual(request['options']['temperature'], 0)

    def test_digest_mismatch_prevents_sending_case(self):
        generator = LocalGenerator('model:tag', expected_digest='f' * 64)
        generator._request = Mock(return_value={'models': [{'name': 'model:tag', 'digest': 'wrong'}]})
        with self.assertRaisesRegex(ValueError, 'digest'):
            generator.generate_measured('question', ('One', 'Two', 'Three', 'Four'), [Document('a', 'evidence')])
        generator._request.assert_called_once_with('/api/tags')


class WithholdingAuditTests(unittest.TestCase):
    def test_only_completed_audit_removes_reviewed_alternate_from_both_conditions(self):
        target, alternate, other = (passage(text) for text in ('Copper wiring.', 'The wires were copper.',
                                                              'The lab opened on Tuesday.'))
        pair = Pair('test-group', 'Which metal?', ('Copper', 'Steel', 'Tin', 'Silver'), 'A', target)
        background = (alternate, other)
        dataset = {'split': 'validation'}
        manifest = {'run_kind': 'validation_retrieval_screen', 'settings': {'background_limit': None},
                    'dataset': dataset,
                    'cases': [{**case, 'corpus_sha256': corpus_fingerprint(docs)}
                              for case, docs in pair.cases(background)]}
        payload = {
            'manifest': manifest, 'summary': {'manifest_sha256': fingerprint(manifest)},
            'records': [{'group_id': pair.group_id, 'question': pair.question, 'reference_answer': 'Copper',
                         'designated_support_id': target.id, 'designated_support': target.text,
                         'candidates': [{'passage_id': alternate.id, 'text': alternate.text}]}],
        }
        with tempfile.TemporaryDirectory() as tmp, patch(
            'wade_research.withholding_review.validation_draft', return_value=([pair], background, dataset)
        ):
            root = Path(tmp)
            screen, review, output = (root / name for name in ('screen.json', 'review.csv', 'audit.json'))
            screen.write_text(json.dumps(payload))
            create_template(screen, review)
            initial = audit(root, root / 'r2.csv', screen, review, output)
            self.assertEqual(initial['pending'], 1)
            with review.open(newline='') as handle:
                rows = list(csv.DictReader(handle))
            rows[0].update(disposition='supported', reviewer='fixture reviewer')
            rows[1].update(disposition='alternate_support', reviewer='fixture reviewer')
            with review.open('w', newline='') as handle:
                writer = csv.DictWriter(handle, fieldnames=FIELDS)
                writer.writeheader()
                writer.writerows(rows)
            completed = audit(root, root / 'r2.csv', screen, review, output)
            self.assertEqual(completed['reviewed'], 1)
            eligible, = json.loads(output.read_text())['groups']
            self.assertEqual(eligible['excluded_alternate_support'], [alternate.id])
            self.assertEqual([case['passages'] for case in eligible['cases']], [2, 1])
            self.assertEqual(eligible['cases'][1]['corpus_sha256'], corpus_fingerprint([other]))
