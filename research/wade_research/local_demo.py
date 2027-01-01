"""Show a controlled evidence gate with real local retrieval and reranking."""

from .comparison import stem_corrections
from .models import LocalModel
from .pipeline import Document, Verification, Verdict, run_arm
from .retrieval import LocalCorpus, embed_documents


def run():
    question = 'What material did the East trial use for wiring, and what day did it start?'
    material = Document('P1', 'The East trial used copper wiring.')
    monday = Document('P2', 'The East trial started on Monday.')
    tuesday = Document('P3', 'The East trial started on Tuesday.')
    distraction = Document('P4', 'The West trial used steel wiring and started on Wednesday.')
    cases = (
        ('complete', [material, monday, distraction], 'answered', Verdict.SUPPORTED),
        ('partial', [material, distraction], 'abstained', Verdict.INSUFFICIENT),
        ('conflicting', [material, monday, tuesday, distraction], 'abstained', Verdict.CONTRADICTORY),
    )
    required = {material.id, monday.id}

    def verify(_, evidence):
        ids = {doc.id for doc in evidence}
        if {monday.id, tuesday.id} <= ids:
            return Verification(Verdict.CONTRADICTORY)
        if required <= ids:
            return Verification(Verdict.SUPPORTED)
        return Verification(Verdict.INSUFFICIENT)

    embedder = LocalModel('embedder', threads=4, local_files_only=True)
    reranker = LocalModel('reranker', threads=4, local_files_only=True)
    vectors = embed_documents([material, monday, tuesday, distraction], embedder)
    results = []
    for name, docs, expected_status, expected_verdict in cases:
        with LocalCorpus(docs, embedder, prepared_vectors=vectors) as index:
            result = run_arm(
                'corrective', question, (), dense=index.dense, keyword=index.keyword,
                rerank=reranker.rerank, verify=verify, correct_queries=stem_corrections,
                generate=lambda *_: 'The East trial used copper wiring and started on Monday.',
            )
        generation_called = 'generate' in result.stage_ms
        if (result.status, result.verdict, generation_called) != (
                expected_status, expected_verdict.value, expected_status == 'answered'):
            raise ValueError(f'Demo case {name} produced an unexpected outcome')
        results.append({
            'case': name, 'status': result.status, 'verdict': result.verdict, 'answer': result.answer,
            'citations': [{'id': doc.id, 'excerpt': doc.text} for doc in docs
                          if generation_called and doc.id in required and doc.id in result.evidence_ids],
            'retrieved_passages': result.evidence_ids, 'retries': result.retries,
            'generation_called': generation_called,
        })
    return {
        'kind': 'controlled-local-demo',
        'real_models': 'GTE-small embeddings and MiniLM reranking',
        'fixtures': 'authored cases, passage-ID verdicts, and a fixed answer',
        'question': question,
        'cases': results,
    }
