"""Fetch the pinned non-commercial SciQ release and prepare review material."""
import csv
import hashlib
import json
import random
import re
import urllib.request
import unicodedata
from pathlib import Path

REVISION = '2c94ad3e1aafab77146f384e23536f97a4849815'
BASE = f'https://huggingface.co/datasets/allenai/sciq/resolve/{REVISION}/data'
SPLITS = ('train', 'validation', 'test')
REVIEW_COUNT = 15
REVIEW_SEED = 20261230
HASHES = {
    'train': '19644360954006d06e9ad3df07bddb34f8535c081b831d48f604603c713ac167',
    'validation': '455dd9f1d725cd3ecbce369799a2fbbdbbfecf51ab84a86d56ba3370dc847b8a',
    'test': '3a719356a29b127fc54ef3c7f51a034db4bd105d5717215e8c85d2aa58d60667',
}


def fetch(root: Path) -> None:
    root.mkdir(parents=True, exist_ok=True)
    for split in SPLITS:
        path = root / f'{split}.parquet'
        if not path.exists():
            url = f'{BASE}/{split}-00000-of-00001.parquet'
            with urllib.request.urlopen(url, timeout=90) as response, path.open('wb') as output:
                while block := response.read(1024 * 1024):
                    output.write(block)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != HASHES[split]:
            raise ValueError(f'{split} dataset hash mismatch; delete the file and fetch it again')
        print(f'{split}: sha256={digest}')


def read(root: Path, split: str) -> list[dict]:
    if split not in SPLITS:
        raise ValueError('Unknown dataset split')
    import duckdb
    connection = duckdb.connect()
    path = str(root / f'{split}.parquet')
    cursor = connection.execute('SELECT * FROM read_parquet(?)', [path])
    columns = [d[0] for d in cursor.description]
    return [dict(zip(columns, row)) for row in cursor.fetchall()]


def norm(text: str) -> str:
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', text).strip()).casefold()


def review_cases(rows, count=REVIEW_COUNT, seed=REVIEW_SEED):
    if count < 1:
        raise ValueError('Choose at least one question')
    rows = [r for r in rows if all(r.get(k) for k in ('question', 'support', 'correct_answer'))]
    rng = random.Random(seed)
    rng.shuffle(rows)
    if len(rows) < count + 1:
        raise ValueError('Not enough validation examples')
    sample = rows[:count]
    candidates = []
    key = []
    for i, row in enumerate(sample):
        pool = [r for r in rows[count:] if norm(r['support']) != norm(row['support'])]
        other = rng.choice(pool) if pool else None
        if other is None:
            raise ValueError('Cannot construct a withheld candidate')
        for condition, passage in [('provided', row['support']), ('withheld_candidate', other['support'])]:
            case_id = hashlib.sha256(f'{seed}:{i}:{condition}'.encode()).hexdigest()[:12]
            key.append({'case_id': case_id, 'candidate_condition': condition})
            candidates.append({'case_id': case_id, 'question': row['question'],
                               'reference_answer': row['correct_answer'], 'evidence': passage,
                               'supports_full_answer': '',
                               'contradiction_or_ambiguity': '', 'reviewer': '', 'notes': ''})
    rng.shuffle(candidates)
    return candidates, key


def review_sheet(root: Path, output: Path, count: int = REVIEW_COUNT,
                 seed: int = REVIEW_SEED, force: bool = False) -> None:
    if output.exists() and not force:
        raise FileExistsError('Review sheet already exists; preserve reviewer edits or use --force')
    candidates, key = review_cases(read(root, 'validation'), count, seed)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('w', newline='', encoding='utf-8') as file:
        writer = csv.DictWriter(file, fieldnames=list(candidates[0]))
        writer.writeheader()
        writer.writerows(candidates)
    output.with_suffix('.key.json').write_text(json.dumps(key, indent=2), encoding='utf-8')
    print(f'Wrote {len(candidates)} validation-only review cases to {output}; candidate labels require human review.')
