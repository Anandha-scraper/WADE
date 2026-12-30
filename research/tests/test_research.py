import unittest
from wade_research.pipeline import Document, Verdict, Verification, reciprocal_rank_fusion, run_arm
from wade_research.metrics import mcnemar_exact, summarize


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b = Document('a','one'), Document('b','two')
        self.calls = []
        self.kw = dict(dense=lambda q: [self.a], keyword=lambda q: [self.b],
                       rerank=lambda q, docs: docs,
                       verify=lambda q, docs: Verification(Verdict.INSUFFICIENT),
                       correct_queries=lambda q: ['rewrite 1', 'rewrite 2', 'ignored'],
                       generate=lambda q, c, e: self.calls.append((q,c,e)) or 'A')

    def test_rrf_deduplicates_and_scores(self):
        self.assertEqual([d.id for d in reciprocal_rank_fusion([self.a,self.a,self.b],[self.b])], ['b','a'])

    def test_insufficient_evidence_never_generates(self):
        r = run_arm('corrective', 'stem', ['secret option'], **self.kw)
        self.assertEqual((r.status, r.retries, self.calls), ('abstained', 2, []))
        self.assertEqual(set(r.evidence_ids), {'a','b'})

    def test_failed_verifier_never_generates(self):
        def fail(*args): raise TimeoutError('secret prompt')
        self.kw['verify'] = fail
        r = run_arm('corrective', 'stem', ['option'], **self.kw)
        self.assertEqual((r.status, r.error, self.calls), ('error', 'TimeoutError', []))
        self.assertEqual(r.evidence_ids, ['a', 'b'])
        self.assertIsNone(r.verdict)
        self.assertNotIn('secret', repr(r))

    def test_reranker_cannot_inject_evidence(self):
        self.kw['rerank'] = lambda q, docs: [Document('injected', 'outside corpus')]
        self.kw['verify'] = lambda q, docs: Verification(Verdict.SUPPORTED)
        result = run_arm('corrective', 'stem', [], **self.kw)
        self.assertEqual((result.status, self.calls), ('error', []))

    def test_contradiction_abstains(self):
        self.kw['verify'] = lambda q,d: Verification(Verdict.CONTRADICTORY)
        self.assertEqual(run_arm('corrective','stem',[],**self.kw).status, 'abstained')

    def test_only_stem_reaches_retrieval(self):
        queries = []
        self.kw['dense'] = lambda q: queries.append(q) or [self.a]
        self.kw['keyword'] = lambda q: queries.append(q) or [self.b]
        r = run_arm('hybrid','question stem',['choice leakage'],**self.kw)
        self.assertEqual(r.status, 'answered')
        self.assertEqual(queries, ['question stem', 'question stem'])

    def test_supported_gate_generates_once(self):
        def unexpected_rewrite(question):
            self.fail('Supported evidence should bypass query rewriting')

        self.kw['verify'] = lambda q,d: Verification(Verdict.SUPPORTED)
        self.kw['correct_queries'] = unexpected_rewrite
        r = run_arm('corrective','stem',['A'],**self.kw)
        self.assertEqual((r.status,r.retries,len(self.calls)), ('answered',0,1))

    def test_correction_stops_after_support_without_pulling_another_query(self):
        def queries(question):
            yield 'rewrite'
            self.fail('Supported evidence should stop consumption of correction queries')

        def verify(question, docs):
            return Verification(Verdict.SUPPORTED if self.b in docs else Verdict.INSUFFICIENT)

        self.kw.update(
            dense=lambda q: [self.a] if q == 'stem' else [self.b],
            keyword=lambda q: [],
            verify=verify,
            correct_queries=queries,
        )
        result = run_arm('corrective', 'stem', ['option'], **self.kw)
        self.assertEqual((result.status, result.retries, len(self.calls)), ('answered', 1, 1))

    def test_corrective_reranks_beyond_baseline_evidence_cutoff(self):
        documents = [Document(f'{i:02}', f'passage {i}') for i in range(20)]
        self.kw.update(dense=lambda q: documents, keyword=lambda q: [],
                       rerank=lambda q, docs: list(reversed(docs)),
                       verify=lambda q, docs: Verification(Verdict.SUPPORTED))
        hybrid = run_arm('hybrid', 'stem', ['option'], **self.kw)
        corrective = run_arm('corrective', 'stem', ['option'], **self.kw)
        self.assertEqual(hybrid.evidence_ids, [doc.id for doc in documents[:7]])
        self.assertEqual(corrective.evidence_ids, [doc.id for doc in documents[-7:][::-1]])

    def test_errors_and_abstentions_count_as_incorrect(self):
        records = [{'case_id':'a','status':'answered','answerable':True,'correct':True},
                   {'case_id':'b','status':'error','answerable':True},
                   {'case_id':'c','status':'abstained','answerable':True}]
        self.assertAlmostEqual(summarize(records)['answerable_accuracy'],1/3)
        self.assertEqual(mcnemar_exact([True,True,False],[False,False,True])['p_value'],1.0)


class SplitTests(unittest.TestCase):
    def test_hygiene_removes_normalized_overlap_and_keeps_test(self):
        from wade_research.splits import split_hygiene, support_corpus
        parts = {'train': [{'question':' Same  Q ', 'support':'x', 'correct_answer':'LEAK'},
                           {'question':'other', 'support':'keep', 'correct_answer':'SECRET'}],
                 'validation': [{'question':'same q', 'support':'y'}],
                 'test': [{'question':'test', 'support':'unrelated'}]}
        clean, overlaps = split_hygiene(parts)
        self.assertEqual(overlaps['question:train:validation'], 1)
        self.assertEqual(len(clean['train']), 1)
        self.assertEqual(list(support_corpus(clean['train']).values()), ['keep'])

    def test_options_are_deterministic(self):
        from wade_research.splits import ordered_options
        row = {'question':'q', 'correct_answer':'a', 'distractor1':'b', 'distractor2':'c', 'distractor3':'d'}
        self.assertEqual(ordered_options(row, 42), ordered_options(row, 42))
        self.assertCountEqual(ordered_options(row, 42), ['a','b','c','d'])

class RunnerTests(unittest.TestCase):
    def test_arms_receive_same_case_and_gate_failure_is_recorded(self):
        from wade_research.runner import run_matched
        document = Document('1','passage')
        calls = []
        def generate(q,choices,docs):
            calls.append((q,tuple(choices)))
            return 'A'
        adapters = dict(dense=lambda q:[document], keyword=lambda q:[document],
                        rerank=lambda q,d:d, verify=lambda q,d:Verification(Verdict.INSUFFICIENT),
                        correct_queries=lambda q:[], generate=generate)
        cases = [{'case_id':'c','question':'stem','choices':['a','b','c','d'],
                  'correct_letter':'A','answerable':True}]
        def build(case):
            self.assertEqual(case, {'case_id': 'c'})
            return adapters

        records = run_matched(cases, build)
        self.assertEqual([r['arm'] for r in records],['dense','hybrid','corrective'])
        self.assertEqual([r['status'] for r in records],['answered','answered','abstained'])
        self.assertEqual(calls, [('stem',('a','b','c','d'))]*2)
        self.assertFalse(records[-1]['correct'])

    def test_setup_failure_and_bad_generator_output_keep_matched_rows(self):
        from wade_research.runner import run_matched
        document = Document('1', 'passage')
        cases = [{'case_id': id_, 'question': 'stem', 'choices': ['a', 'b', 'c', 'd'],
                  'correct_letter': 'A', 'answerable': True}
                 for id_ in ('setup_failure', 'invalid_option', 'invalid_type')]

        def build(case):
            if case['case_id'] == 'setup_failure':
                raise TimeoutError('private detail')
            output = 'leading prose A' if case['case_id'] == 'invalid_option' else 1
            return dict(dense=lambda q: [document], keyword=lambda q: [],
                        rerank=lambda q, docs: docs, verify=lambda q, docs: Verification(Verdict.SUPPORTED),
                        correct_queries=lambda q: [], generate=lambda q, choices, docs: output)

        records = run_matched(cases, build)
        self.assertEqual(len(records), 9)
        self.assertTrue(all(r['status'] == 'error' and not r['correct'] for r in records))
        self.assertEqual([r['error'] for r in records], ['TimeoutError'] * 3 + ['InvalidOption'] * 3 + ['ValueError'] * 3)
        self.assertEqual(summarize(records[3:4])['coverage'], 0)
        self.assertNotIn('private detail', repr(records))

    def test_gate_summary_uses_runner_verdict(self):
        records = [{'case_id': 'a', 'status': 'answered', 'answerable': True,
                    'verdict': 'supported', 'evidence_sufficient': False}]
        result = summarize(records)
        self.assertEqual(result['gate_audited'], 1)
        self.assertEqual(result['gate_error_rate'], 1)

class CalibrationTests(unittest.TestCase):
    def test_diagnostic_requires_review_and_does_not_count_uncertain(self):
        import csv, json, tempfile, hashlib
        from pathlib import Path
        from wade_research.calibration import report
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sheet, scores, output = root/'review.csv', root/'scores.json', root/'out.json'
            fields = ['case_id','supports_full_answer','contradiction_or_ambiguity','reviewer','question','evidence',
                      'reference_answer']
            rows = [dict(zip(fields, values)) for values in [
                ('a','yes','no','reviewer','q','e','r'), ('b','no','no','reviewer','q','e','r'),
                ('c','uncertain','no','reviewer','q','e','r')]]
            with sheet.open('w',newline='') as f:
                writer=csv.DictWriter(f,fieldnames=fields); writer.writeheader(); writer.writerows(rows)
            digest=hashlib.sha256(b'q\0e').hexdigest()
            scores.write_text(json.dumps({'model':'test', 'revision':'test', 'scores':[
                {'case_id':'a','content_sha256':digest,'answerability_raw_score':2}, {'case_id':'b','content_sha256':digest,'answerability_raw_score':0},
                {'case_id':'c','content_sha256':digest,'answerability_raw_score':9}]}))
            report(sheet,scores,output)
            result=json.loads(output.read_text())
            self.assertEqual(result['uncertain_excluded'],1)
            self.assertEqual(result['supported_above_threshold'],1)
            rows[0]['reviewer']=''
            with sheet.open('w',newline='') as f:
                writer=csv.DictWriter(f,fieldnames=fields); writer.writeheader(); writer.writerows(rows)
            with self.assertRaises(ValueError): report(sheet,scores,output)

if __name__ == '__main__': unittest.main()
