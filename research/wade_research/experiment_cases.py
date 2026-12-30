"""Build paired evidence conditions without putting answer labels in retrieval."""
from dataclasses import dataclass
import hashlib
from pathlib import Path

from .checkpoint import fingerprint
from .dataset import HASHES, REVISION, SPLITS, norm, read
from .pipeline import Document
from .review import digest, read_review
from .splits import ordered_options, split_hygiene, support_corpus

SEED = 20261230


def passage(text):
    return Document(digest(norm(text)), text)


@dataclass(frozen=True)
class Pair:
    group_id: str
    question: str
    choices: tuple[str, ...]
    correct_letter: str
    support: Document
    excluded_ids: tuple[str, ...] = ()

    def cases(self, background, *, reviewed=False):
        docs = {doc.id: doc for doc in background}
        if len(docs) != len(background):
            raise ValueError('Background passage IDs must be unique')
        if not set(self.excluded_ids).issubset(docs):
            raise ValueError('Alternate support exclusion is outside the background corpus')
        removed = set(self.excluded_ids)
        removed.update(doc.id for doc in docs.values() if norm(doc.text) == norm(self.support.text))
        withheld = tuple(doc for id_, doc in sorted(docs.items()) if id_ not in removed)
        present = tuple(sorted((*withheld, self.support), key=lambda doc: doc.id))
        return [(self._case('present', reviewed), present), (self._case('withheld', reviewed), withheld)]

    def _case(self, condition, reviewed):
        return {'case_id': digest(f'{self.group_id}:{condition}'), 'group_id': self.group_id,
                'condition': condition, 'question': self.question, 'choices': self.choices,
                'correct_letter': self.correct_letter,
                'answerable': condition == 'present' if reviewed else None}


def corpus_fingerprint(documents):
    return fingerprint(sorted((doc.id, doc.text) for doc in documents))


def validation_draft(root: Path, review_sheet: Path, count, background_limit):
    if count < 1 or (background_limit is not None and background_limit < 1):
        raise ValueError('Choose positive validation and background sizes')
    for split in SPLITS:
        if hashlib.sha256((root / f'{split}.parquet').read_bytes()).hexdigest() != HASHES[split]:
            raise ValueError(f'{split} does not match pinned SciQ data')
    # Read test text for the existing overlap audit only. Selection uses validation.
    cleaned, _ = split_hygiene({split: read(root, split) for split in SPLITS})
    _, overlaps = split_hygiene(cleaned)
    if any(overlaps.values()):
        raise ValueError('Cleaning left exact overlap between splits')
    r2_rows = read_review(review_sheet)
    used_stems = {norm(row['question']) for row in r2_rows}
    used_passages = {norm(row['evidence']) for row in r2_rows}
    candidates = []
    for row in cleaned['validation']:
        fields = ('question', 'support', 'correct_answer', 'distractor1', 'distractor2', 'distractor3')
        if any(not row.get(field) or not norm(row[field]) for field in fields):
            continue
        choices = tuple(ordered_options(row, SEED))
        if len({norm(choice) for choice in choices}) != 4:
            continue
        group_id = digest(norm(row['question']))
        candidates.append(Pair(group_id, row['question'], choices,
                               'ABCD'[choices.index(row['correct_answer'])], passage(row['support'])))
    candidates.sort(key=lambda pair: (digest(f'{SEED}:{pair.group_id}'), pair.support.id))
    pairs = []
    for pair in candidates:
        stem, support = norm(pair.question), norm(pair.support.text)
        if stem in used_stems or support in used_passages:
            continue
        pairs.append(pair)
        used_stems.add(stem)
        used_passages.add(support)
        if len(pairs) == count:
            break
    if len(pairs) != count:
        raise ValueError('Not enough distinct validation groups outside the R2 worksheet')
    passages = support_corpus(cleaned['train'])
    ids = sorted(passages, key=lambda id_: digest(f'{SEED}:background:{id_}'))[:background_limit]
    background = tuple(Document(id_, passages[id_]) for id_ in ids)
    return pairs, background, {'revision': REVISION, 'file_sha256': HASHES, 'split': 'validation',
                               'available_background_passages': len(passages)}
