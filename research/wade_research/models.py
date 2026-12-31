"""Pinned local CPU models used by the research experiments, never the hosted app."""
import numpy as np
import onnxruntime as ort
from huggingface_hub import snapshot_download
from tokenizers import Tokenizer

MODELS = {
    'embedder': ('Supabase/gte-small', '93b36ff09519291b77d6000d2e86bd8565378086', 'onnx/model_quantized.onnx'),
    'reranker': ('cross-encoder/ms-marco-MiniLM-L6-v2', '233902d25c440f23af6f7d6e94d2946bac0bee0a', 'onnx/model_quint8_avx2.onnx'),
}


class LocalModel:
    def __init__(self, kind: str, *, threads=None, truncate=True, local_files_only=False):
        repository, revision, weight = MODELS[kind]
        root = snapshot_download(repo_id=repository, revision=revision,
                                 allow_patterns=['tokenizer.json', weight], local_files_only=local_files_only)
        self.tokenizer = Tokenizer.from_file(f'{root}/tokenizer.json')
        if truncate:
            self.tokenizer.enable_truncation(max_length=512)
        else:
            self.tokenizer.no_truncation()
        self.tokenizer.enable_padding()
        options = ort.SessionOptions()
        if threads is not None:
            options.intra_op_num_threads = threads
        self.session = ort.InferenceSession(f'{root}/{weight}', sess_options=options,
                                            providers=['CPUExecutionProvider'])
        self.kind = kind

    def infer(self, items):
        return self.infer_encoded(self.tokenizer.encode_batch(items))

    def infer_encoded(self, encodings, *, run_options=None):
        arrays = {'input_ids': np.asarray([x.ids for x in encodings], dtype=np.int64),
                  'attention_mask': np.asarray([x.attention_mask for x in encodings], dtype=np.int64),
                  'token_type_ids': np.asarray([x.type_ids for x in encodings], dtype=np.int64)}
        inputs = {item.name: arrays[item.name] for item in self.session.get_inputs()}
        output = self.session.run(None, inputs, run_options=run_options)[0]
        if self.kind == 'embedder':
            mask = arrays['attention_mask'][..., None]
            vectors = (output * mask).sum(axis=1) / np.maximum(mask.sum(axis=1), 1)
            return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)
        return output.reshape(-1)

    def rerank(self, question, docs):
        if not docs:
            return []
        scores = self.infer([(question, doc.text) for doc in docs])
        return [docs[i] for i in sorted(range(len(docs)), key=lambda i: (-float(scores[i]), docs[i].id))]


class AnswerabilityCandidate:
    """Experimental SQuAD2 span-score candidate, not a production safety verifier.

    It cannot guarantee full multipart support or detect contradictions. Scores
    require human validation and must not be used as an automatic gate as-is.
    """
    repository = 'omar2205/roberta-base-squad2-onnx'
    revision = '2986189b8bb6205b632efbde0704f5fd59f6d528'
    weight = 'onnx/model_quantized.onnx'

    def __init__(self, threads=None):
        root = snapshot_download(repo_id=self.repository, revision=self.revision,
                                 allow_patterns=['tokenizer.json', self.weight])
        self.tokenizer = Tokenizer.from_file(f'{root}/tokenizer.json')
        self.tokenizer.enable_truncation(max_length=512, strategy='only_second')
        options = ort.SessionOptions()
        if threads is not None:
            options.intra_op_num_threads = threads
        self.session = ort.InferenceSession(f'{root}/{self.weight}', sess_options=options,
                                            providers=['CPUExecutionProvider'])

    def score(self, question, passage):
        encoded = self.tokenizer.encode(question, passage)
        arrays = {'input_ids': np.asarray([encoded.ids], dtype=np.int64),
                  'attention_mask': np.asarray([encoded.attention_mask], dtype=np.int64),
                  'token_type_ids': np.asarray([encoded.type_ids], dtype=np.int64)}
        outputs = self.session.run(None, {i.name: arrays[i.name] for i in self.session.get_inputs()})
        if len(outputs) != 2:
            raise ValueError('Unexpected answerability model output')
        start, end = outputs[0][0], outputs[1][0]
        allowed = [i for i, seq in enumerate(encoded.sequence_ids) if seq == 1 and encoded.attention_mask[i]]
        if not allowed:
            raise ValueError('No passage tokens')
        # SQuAD2 compares the best span against the no-answer CLS score.
        best = max(float(start[i] + end[j]) for i in allowed for j in allowed if i <= j < i + 30)
        return best - float(start[0] + end[0])
