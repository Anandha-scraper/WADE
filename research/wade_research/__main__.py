import argparse
from pathlib import Path
from .dataset import REVIEW_COUNT, REVIEW_SEED, fetch, review_sheet

parser = argparse.ArgumentParser(description='WADE local research utilities')
sub = parser.add_subparsers(dest='command', required=True)
sub.add_parser('fetch-sciq')
sub.add_parser('audit-splits')
sub.add_parser('retrieval-smoke')
audit = sub.add_parser('review-audit')
audit.add_argument('--sheet', type=Path, default=Path('research/data/validation-review.csv'))
audit.add_argument('--key', type=Path)
audit.add_argument('--scores', type=Path, default=Path('research/results/validation-answerability-scores.json'))
audit.add_argument('--output', type=Path, default=Path('research/results/r2-review-audit.json'))
calibration = sub.add_parser('review-diagnostic')
calibration.add_argument('--sheet', type=Path, default=Path('research/data/validation-review.csv'))
calibration.add_argument('--scores', type=Path, default=Path('research/results/validation-answerability-scores.json'))
calibration.add_argument('--output', type=Path, default=Path('research/results/review-diagnostic.json'))
confirmation = sub.add_parser('review-confirm')
confirmation.add_argument('--development', type=Path, required=True)
confirmation.add_argument('--sheet', type=Path, required=True)
confirmation.add_argument('--scores', type=Path, required=True)
confirmation.add_argument('--output', type=Path, required=True)
probe = sub.add_parser('verifier-probe')
probe.add_argument('candidate', choices=('span', 'minilm', 'deberta'))
probe.add_argument('--output', type=Path)
score = sub.add_parser('score-review')
score.add_argument('--sheet', type=Path, default=Path('research/data/validation-review.csv'))
score.add_argument('--output', type=Path, default=Path('research/results/validation-answerability-scores.json'))
pilot = sub.add_parser('capacity-pilot')
pilot.add_argument('--questions', type=int, default=10)
pilot.add_argument('--documents', type=int, default=30)
pilot.add_argument('--output', type=Path, default=Path('research/results/capacity-pilot.json'))
review = sub.add_parser('review-sheet')
review.add_argument('--questions', type=int, default=REVIEW_COUNT)
review.add_argument('--force', action='store_true', help='overwrite an existing sheet and its labels')
review.add_argument('--seed', type=int, default=REVIEW_SEED)
review.add_argument('--output', type=Path, default=Path('research/data/validation-review.csv'))
args = parser.parse_args()
root = Path('research/data/sciq')
if args.command == 'fetch-sciq':
    fetch(root)
elif args.command == 'review-audit':
    from .review import audit_initial
    audit_initial(root, args.sheet, args.scores, args.output, args.key)
elif args.command == 'review-diagnostic':
    from .calibration import report
    report(args.sheet, args.scores, args.output)
elif args.command == 'review-confirm':
    from .calibration import confirm
    confirm(args.development, args.sheet, args.scores, args.output)
elif args.command == 'verifier-probe':
    from .verifier_probe import run
    output = args.output or Path(f'research/results/r2-probe-{args.candidate}.json')
    run(args.candidate, output)
elif args.command == 'retrieval-smoke':
    from .retrieval_smoke import run
    run(root)
elif args.command == 'score-review':
    from .score_review import run
    run(args.sheet, args.output)
elif args.command == 'audit-splits':
    import json
    from .dataset import read
    from .splits import split_hygiene
    parts = {split: read(root, split) for split in ('train','validation','test')}
    clean, overlaps = split_hygiene(parts)
    print(json.dumps({'exact_overlaps': overlaps, 'clean_rows': {s: len(rows) for s,rows in clean.items()}}, indent=2))
elif args.command == 'capacity-pilot':
    from .pilot import run
    run(root, args.output, args.questions, args.documents)
elif args.command == 'review-sheet':
    review_sheet(root, args.output, args.questions, args.seed, args.force)
