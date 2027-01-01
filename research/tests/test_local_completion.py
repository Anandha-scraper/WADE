import csv
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from wade_research.ai_review import audit
from wade_research.pipeline import Document
from wade_research.retrieval_benchmark import _measure, _summarize
from wade_research.review import digest


class LocalCompletionTest(unittest.TestCase):
    def test_review_requires_ai_provenance_content_identity_and_valid_citations(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / 'human.csv'
            annotations = root / 'ai.csv'
            case = {
                'case_id': 'case-1', 'question': 'Which material?', 'reference_answer': 'copper',
                'evidence': 'The wire is copper. The tube is steel.',
                'supports_full_answer': '', 'contradiction_or_ambiguity': '', 'reviewer': '',
            }
            with source.open('x', newline='', encoding='utf-8') as file:
                writer = csv.DictWriter(file, fieldnames=list(case))
                writer.writeheader()
                writer.writerow(case)
            original = source.read_bytes()
            annotation = {
                'case_id': 'case-1',
                'question_reference_evidence_sha256': digest('Which material?\0copper\0' + case['evidence']),
                'reviewed_by': 'Codex (AI)', 'full_support': 'yes',
                'contradiction_or_ambiguity': 'no', 'evidence_sentences': '1',
                'rationale': 'The first sentence names the wire material.',
            }

            def write_review(**overrides):
                with annotations.open('w', newline='', encoding='utf-8') as file:
                    writer = csv.DictWriter(file, fieldnames=list(annotation))
                    writer.writeheader()
                    writer.writerow({**annotation, **overrides})

            write_review()
            summary = audit(source, annotations)
            self.assertEqual(summary['full_support_yes'], 1)
            self.assertEqual(summary['human_rows_complete'], 0)
            for change in (
                {'evidence_sentences': '3'}, {'reviewed_by': 'human'},
                {'question_reference_evidence_sha256': 'changed'}, {'case_id': 'other'},
            ):
                with self.subTest(change=change):
                    write_review(**change)
                    with self.assertRaises(ValueError):
                        audit(source, annotations)
            self.assertEqual(source.read_bytes(), original)

    def test_rerank_error_remains_a_miss_and_keeps_other_method_results(self):
        target = Document('a', 'Target')
        other = Document('b', 'Distractor')

        class Search:
            def dense(self, question):
                return [other, target]

            def keyword(self, question):
                return [target]

        class BadReranker:
            def rerank(self, question, docs):
                return [Document('outside', 'Outside the candidate pool')]

        rows = [_measure(Search(), BadReranker(), 'question', 'a', 'What is the target?')]
        summary = _summarize(rows)
        self.assertEqual(summary['dense']['hits_at_k'], {'1': 0, '3': 1, '7': 1})
        self.assertEqual(summary['hybrid']['recall_at_k']['1'], 1)
        self.assertEqual(summary['reranked']['errors'], 1)
        self.assertEqual(summary['reranked']['recall_at_k']['7'], 0)
        self.assertEqual(summary['reranked']['timed_queries'], 0)
