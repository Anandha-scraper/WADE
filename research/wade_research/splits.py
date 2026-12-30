"""Split hygiene and stable option order; never include answers in the corpus."""
import hashlib
import random
from .dataset import norm


def split_hygiene(parts):
    required = {'train','validation','test'}
    if set(parts) != required:
        raise ValueError('Expected train, validation and test splits')
    def values(split, field):
        return {norm(r[field]) for r in parts[split] if r.get(field)}
    overlaps = {}
    for field in ('question','support'):
        for a,b in (('train','validation'),('train','test'),('validation','test')):
            overlaps[f'{field}:{a}:{b}'] = len(values(a,field) & values(b,field))
    # Preserve the test partition, drop contaminated validation, then training.
    clean = {'test': list(parts['test'])}
    def exclude(rows, protected):
        questions = {norm(r['question']) for r in protected if r.get('question')}
        supports = {norm(r['support']) for r in protected if r.get('support')}
        return [r for r in rows if not (r.get('question') and norm(r['question']) in questions)
                and not (r.get('support') and norm(r['support']) in supports)]
    clean['validation'] = exclude(parts['validation'], clean['test'])
    clean['train'] = exclude(parts['train'], clean['validation'] + clean['test'])
    return clean, overlaps


def ordered_options(row, seed):
    choices = [row['correct_answer'], row['distractor1'], row['distractor2'], row['distractor3']]
    derived = hashlib.sha256(f"{seed}:{row['question']}".encode('utf-8')).digest()
    random.Random(int.from_bytes(derived, 'big')).shuffle(choices)
    return choices


def support_corpus(rows):
    """Index only support passages; never index questions, choices or answers."""
    passages = {}
    for row in rows:
        text = row.get('support') or ''
        if text.strip():
            key = hashlib.sha256(norm(text).encode()).hexdigest()
            passages.setdefault(key, text)
    return passages
