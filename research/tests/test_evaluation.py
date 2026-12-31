import csv
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from wade_research.checkpoint import canonical, execute
from wade_research.dataset import HASHES, REVISION
from wade_research.evaluation import AUDIT_FIELDS, audit_template, report
from wade_research.evaluation_metrics import summarize_evaluation
from wade_research.experiment_cases import passage
from wade_research.pipeline import Verification, Verdict
from wade_research.runner import ARMS


class StatisticsTests(unittest.TestCase):
    def test_holm_uses_all_three_predeclared_paired_comparisons(self):
        cases = [{'case_id': str(index), 'group_id': str(index), 'condition': 'present',
                  'answerable': True} for index in range(9)]
        outcomes = {}
        for index in range(8):
            for arm in ARMS:
                outcomes[str(index), arm] = {
                    'case_id': str(index), 'arm': arm, 'status': 'answered',
                    'answerable': True, 'correct': arm == 'corrective' or (arm == 'hybrid' and index >= 6),
                    'error_stage': None, 'retries': 0, 'elapsed_ms': 1, 'stage_ms': {},
                }
        outcomes['8', 'dense'] = {**outcomes['0', 'dense'], 'case_id': '8', 'correct': True}
        result = summarize_evaluation(cases, outcomes, {}, set())
        paired = result['paired_primary']
        self.assertEqual(paired['common_complete_questions'], 8)
        self.assertEqual(paired['incomplete_primary_ids'], ['8'])
        contrasts = paired['contrasts']
        self.assertEqual([row['p_value'] for row in contrasts], [0.03125, 0.0078125, 0.5])
        self.assertEqual([row['holm_p_value'] for row in contrasts], [0.0625, 0.0234375, 0.5])
        self.assertEqual(contrasts[1]['bootstrap_95'], [1.0, 1.0])


class EvaluationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.manifest_path = self.root / 'manifest.json'
        self.checkpoint = self.root / 'checkpoint.sqlite3'
        self.passage_path = self.root / 'passages.json'
        self.doc = passage('Authored test evidence for a fixture.')
        self.passage_path.write_text(json.dumps({self.doc.id: self.doc.text}), encoding='utf-8')
        cases = [
            {'case_id': f'{group}-{condition}', 'group_id': group, 'condition': condition,
             'question': f'Authored question {group}', 'choices': ['one', 'two', 'three', 'four'],
             'correct_letter': 'A', 'answerable': condition == 'present',
             'corpus_sha256': ('a' if condition == 'present' else 'b') * 64}
            for group in ('g1', 'g2') for condition in ('present', 'withheld')
        ]
        protocol = Path(__file__).resolve().parents[1] / 'docs/r1-protocol.md'
        # Exercise the future manifest format in a temporary workspace only.
        self.manifest = {
            'schema_version': 1, 'run_kind': 'heldout_sciq', 'benchmark_results': True, 'arms': ARMS,
            'dataset': {'split': 'test', 'revision': REVISION, 'file_sha256': HASHES},
            'analysis_protocol_sha256': hashlib.sha256(protocol.read_bytes()).hexdigest(),
            'adapters': {'verifier': {'model': 'fixture-verifier', 'revision': 'fixture'},
                         'generator': {'model': 'fixture-generator', 'revision': 'fixture'}},
            'cases': cases,
        }
        self.manifest_path.write_text(canonical(self.manifest), encoding='utf-8')

        def setup(_):
            return dict(dense=lambda q: [self.doc], keyword=lambda q: [self.doc],
                        rerank=lambda q, docs: docs, verify=lambda *args: Verification(Verdict.SUPPORTED),
                        correct_queries=lambda q: [], generate=lambda *args: 'A')

        runtime_cases = [{key: value for key, value in case.items() if key != 'corpus_sha256'} for case in cases]
        execute(self.checkpoint, self.manifest, runtime_cases, setup)

    def _write_audits(self, rows, target):
        with target.open('w', encoding='utf-8', newline='') as handle:
            writer = csv.DictWriter(handle, fieldnames=AUDIT_FIELDS)
            writer.writeheader()
            writer.writerows(rows)

    def test_report_keeps_errors_and_unrun_rows_and_joins_audits(self):
        with sqlite3.connect(self.checkpoint) as db:
            db.execute("DELETE FROM attempts WHERE case_id='g2-present' AND arm='corrective'")
            raw, = db.execute("SELECT record FROM attempts WHERE case_id='g1-present' AND arm='dense'").fetchone()
            row = json.loads(raw)
            row.update(status='error', correct=False, answer=None, error='TimeoutError', error_stage='generate')
            db.execute("UPDATE attempts SET record=? WHERE case_id='g1-present' AND arm='dense'", (canonical(row),))
        audit = self.root / 'audit.csv'
        self.assertEqual(audit_template(self.manifest_path, self.checkpoint, self.passage_path, audit), 11)
        with audit.open(newline='') as handle:
            reviews = list(csv.DictReader(handle))
        by_key = {(row['case_id'], row['arm']): row for row in reviews}
        by_key['g1-withheld', 'corrective'].update(answer_supported='no', evidence_sufficient='no',
                                                 reviewer='fixture reviewer')
        by_key['g1-present', 'corrective'].update(answer_supported='yes', evidence_sufficient='yes',
                                                support_in_top7='yes', reviewer='fixture reviewer')
        self._write_audits(reviews, audit)
        destination = self.root / 'report'
        self.assertEqual(report(self.manifest_path, self.checkpoint, destination, audit),
                         {'status': 'incomplete', 'finished': 11, 'unrun': 1})
        results = json.loads((destination / 'analysis.json').read_text())
        self.assertEqual(results['paired_primary']['common_complete_questions'], 1)
        self.assertEqual(results['failures'][0]['error_stage'], 'generate')
        cohorts = {(row['condition'], row['arm']): row for row in results['cohorts']}
        self.assertEqual(cohorts['present', 'dense']['answerable_accuracy']['rate'], 0.5)
        self.assertEqual(cohorts['present', 'corrective']['frozen_accuracy_bounds_if_unrun'], [0.5, 1.0])
        self.assertEqual(cohorts['present', 'corrective']['claim_faithfulness']['rate'], 1.0)
        self.assertEqual(cohorts['withheld', 'corrective']['gate_false_pass_rate']['rate'], 1.0)
        self.assertEqual(cohorts['withheld', 'corrective']['unsupported_answer_rate']['denominator'], 1)
        self.assertTrue((destination / 'summary.md').exists())
        by_key['g1-present', 'corrective']['question'] = 'Changed question'
        self._write_audits(reviews, audit)
        with self.assertRaisesRegex(ValueError, 'changed'):
            report(self.manifest_path, self.checkpoint, self.root / 'another-report', audit)

    def test_rejects_draft_or_foreign_manifest_before_writing(self):
        destination = self.root / 'report'
        draft = {**self.manifest, 'run_kind': 'authored_fixture', 'benchmark_results': False}
        self.manifest_path.write_text(canonical(draft))
        with self.assertRaisesRegex(ValueError, 'frozen held-out'):
            report(self.manifest_path, self.checkpoint, destination)
        self.manifest_path.write_text(canonical({**self.manifest, 'audit_group_ids': ['g1']}))
        with self.assertRaisesRegex(ValueError, 'differs'):
            report(self.manifest_path, self.checkpoint, destination)
        self.assertFalse(destination.exists())
