import csv
import json
import tempfile
import unittest
from pathlib import Path

from wade_research.calibration import confirm, report
from wade_research.pipeline import Document, Verification, Verdict, run_arm
from wade_research.review import IDENTITY, LABEL_FIELDS, digest, read_review, read_scores


class ReviewTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.development = self.root / 'development.json'

    def inputs(self, name, cases, *, revision='rev1'):
        sheet = self.root / f'{name}.csv'
        scores = self.root / f'{name}.scores.json'
        payload = []
        with sheet.open('w', newline='', encoding='utf-8') as file:
            writer = csv.DictWriter(file, fieldnames=IDENTITY + LABEL_FIELDS)
            writer.writeheader()
            for index, (question, evidence, support, contradiction, value) in enumerate(cases):
                id_ = f'{name}-{index}'
                writer.writerow(dict(zip(IDENTITY + LABEL_FIELDS,
                                         (id_, question, 'reference', evidence, support, contradiction, 'reviewer'))))
                payload.append({'case_id': id_, 'content_sha256': digest(question + '\0' + evidence),
                                'reference_sha256': digest('reference'), 'answerability_raw_score': value})
        scores.write_text(json.dumps({'model': 'candidate', 'revision': revision, 'scores': payload}))
        return sheet, scores

    def freeze(self):
        sheet, scores = self.inputs('dev', [
            ('dev stem', 'full evidence', 'yes', 'no', 6),
            ('dev stem', 'contradiction', 'yes', 'yes', 2),
        ])
        report(sheet, scores, self.development)

    def test_confirmation_carries_threshold_and_groups_repeated_conditions(self):
        self.freeze()
        sheet, scores = self.inputs('new', [
            ('another stem', 'required claim', 'yes', 'no', 3),
            ('another stem', 'first partial', 'no', 'no', 1),
            (' ANOTHER STEM ', 'second partial', 'no', 'no', 0),
            ('unresolved question', 'unresolved passage', 'yes', 'uncertain', 5),
        ])
        output = self.root / 'confirmation.json'
        confirm(self.development, sheet, scores, output)
        confirmed = json.loads(output.read_text())
        self.assertEqual(confirmed['negative_question_groups'], 1)
        self.assertEqual(confirmed['negative_groups_with_false_pass'], 0)
        self.assertEqual(confirmed['positive_groups_fully_accepted'], 1)
        self.assertEqual(confirmed['uncertain_excluded'], 1)
        self.assertAlmostEqual(confirmed['zero_false_pass_exact_one_sided_upper_95'], 0.95)
        self.assertGreater(confirmed['threshold'], 2)

    def test_confirmation_refuses_overlap_or_model_change(self):
        self.freeze()
        output = self.root / 'confirmation.json'
        for name, question, evidence, revision, reason in (
            ('stem', ' DEV Stem ', 'new evidence', 'rev1', 'question'),
            ('evidence', 'unseen stem', ' FULL Evidence ', 'rev1', 'evidence'),
            ('revision', 'unseen stem', 'new evidence', 'rev2', 'revision'),
        ):
            with self.subTest(name=name):
                sheet, scores = self.inputs(name, [(question, evidence, 'yes', 'no', 3)], revision=revision)
                with self.assertRaisesRegex(ValueError, reason):
                    confirm(self.development, sheet, scores, output)
                self.assertFalse(output.exists())

    def test_score_integrity_refuses_reference_edits_and_nonfinite_scores(self):
        sheet, scores = self.inputs('new', [('stem', 'evidence', 'yes', 'no', float('nan'))])
        rows = read_review(sheet)
        with self.assertRaisesRegex(ValueError, 'finite'):
            read_scores(scores, rows)
        rows[0]['reference_answer'] = 'changed'
        with self.assertRaisesRegex(ValueError, 'Reference answer changed'):
            read_scores(scores, rows)


class GateContractTests(unittest.TestCase):
    def test_only_full_support_allows_generation(self):
        outcomes = (
            ('full', Verification(Verdict.SUPPORTED), 'answered'),
            ('missing', Verification(Verdict.INSUFFICIENT), 'abstained'),
            ('partial', Verification(Verdict.INSUFFICIENT), 'abstained'),
            ('contradictory', Verification(Verdict.CONTRADICTORY), 'abstained'),
            ('malformed', {'verdict': 'supported'}, 'error'),
            ('unavailable', TimeoutError('private'), 'error'),
        )
        for name, verdict, expected in outcomes:
            with self.subTest(name=name):
                doc = Document('d', 'evidence')
                generation_calls = []

                def verify(question, docs):
                    if isinstance(verdict, TimeoutError):
                        raise verdict
                    return verdict

                result = run_arm('corrective', 'stem', ['option'], dense=lambda q: [doc],
                                 keyword=lambda q: [], rerank=lambda q, ds: ds,
                                 verify=verify, correct_queries=lambda q: [],
                                 generate=lambda *args: generation_calls.append(args) or 'A')
                self.assertEqual(result.status, expected)
                self.assertEqual(len(generation_calls), int(name == 'full'))
                if expected == 'error':
                    self.assertIsNone(result.verdict)
