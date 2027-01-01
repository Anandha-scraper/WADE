import argparse
from pathlib import Path
from .dataset import REVIEW_COUNT, REVIEW_SEED, fetch, review_sheet

parser = argparse.ArgumentParser(description='WADE local research utilities')
sub = parser.add_subparsers(dest='command', required=True)
sub.add_parser('fetch-sciq')
sub.add_parser('audit-splits')
sub.add_parser('retrieval-smoke')
sub.add_parser('local-demo')
ai_audit = sub.add_parser('ai-review-audit')
ai_audit.add_argument('--sheet', type=Path, default=Path('research/data/validation-review.csv'))
ai_audit.add_argument('--annotations', type=Path, default=Path('research/data/validation-ai-review.csv'))
benchmark = sub.add_parser('retrieval-benchmark')
benchmark_modes = benchmark.add_subparsers(dest='benchmark_mode', required=True)
benchmark_freeze = benchmark_modes.add_parser('freeze')
benchmark_run = benchmark_modes.add_parser('run')
for action in (benchmark_freeze, benchmark_run):
    action.add_argument('--manifest', type=Path, required=True)
benchmark_run.add_argument('--output', type=Path, required=True)
service = sub.add_parser('model-service')
service_modes = service.add_subparsers(dest='service_mode', required=True)
service_token = service_modes.add_parser('init-token')
service_serve = service_modes.add_parser('serve')
service_probe = service_modes.add_parser('probe')
for action in (service_token, service_serve, service_probe):
    action.add_argument('--token-file', type=Path, required=True)
for action in (service_serve, service_probe):
    action.add_argument('--port', type=int)
service_probe.add_argument('--benchmark', type=Path)
comparison = sub.add_parser('comparison')
comparison_modes = comparison.add_subparsers(dest='mode', required=True)
comparison_modes.add_parser('status')
comparison_modes.add_parser('pilot')
fixture = comparison_modes.add_parser('fixture')
fixture.add_argument('--checkpoint', type=Path, default=Path('research/results/r3-fixture.sqlite3'))
screen = comparison_modes.add_parser('validation-screen')
screen.add_argument('--output', type=Path, default=Path('research/results/r3-validation-screen.json'))
screen.add_argument('--questions', type=int, default=4)
background = screen.add_mutually_exclusive_group()
background.add_argument('--background-limit', type=int, default=512)
background.add_argument('--full-background', action='store_true')
audit_template = comparison_modes.add_parser('audit-template')
audit_template.add_argument('--screen', type=Path, required=True)
audit_template.add_argument('--output', type=Path, required=True)
audit_check = comparison_modes.add_parser('audit-check')
audit_check.add_argument('--screen', type=Path, required=True)
audit_check.add_argument('--reviews', type=Path, required=True)
audit_check.add_argument('--output', type=Path, required=True)
evaluation = sub.add_parser('evaluation')
evaluation_modes = evaluation.add_subparsers(dest='mode', required=True)
evaluation_audit = evaluation_modes.add_parser('audit-template')
evaluation_report = evaluation_modes.add_parser('report')
for action in (evaluation_audit, evaluation_report):
    action.add_argument('--manifest', type=Path, required=True)
    action.add_argument('--checkpoint', type=Path, required=True)
evaluation_audit.add_argument('--passages', type=Path, required=True)
evaluation_audit.add_argument('--output', type=Path, required=True)
evaluation_report.add_argument('--audit', type=Path)
evaluation_report.add_argument('--output-dir', type=Path, required=True)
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
elif args.command == 'model-service':
    import asyncio
    import json
    from .model_service import PORT, ServiceError, create_token_file, serve

    port = getattr(args, 'port', None)
    if port is None:
        port = PORT
    if not 1 <= port <= 65535:
        parser.error('Choose a TCP port from 1 to 65535')
    try:
        if args.service_mode == 'init-token':
            create_token_file(args.token_file)
            print('Created private service token file.')
        elif args.service_mode == 'serve':
            serve(port, args.token_file)
        else:
            from .service_probe import probe
            print(json.dumps(asyncio.run(probe(port, args.token_file, args.benchmark)), indent=2))
    except FileExistsError:
        parser.exit(2, 'Model service: token file already exists. Choose a fresh path to rotate it.\n')
    except OSError:
        parser.exit(2, 'Model service: local file or loopback binding unavailable.\n')
    except (ValueError, ServiceError) as exc:
        parser.exit(2, f'Model service: {exc}\n')
elif args.command == 'comparison':
    from .comparison import print_summary, readiness, run_fixture, run_screen
    sheet = Path('research/data/validation-review.csv')
    try:
        if args.mode == 'fixture':
            print_summary(run_fixture(args.checkpoint))
        elif args.mode == 'validation-screen':
            limit = None if args.full_background else args.background_limit
            print_summary(run_screen(root, sheet, args.output, args.questions, limit))
        elif args.mode == 'audit-template':
            from .withholding_review import create_template
            print_summary(create_template(args.screen, args.output))
        elif args.mode == 'audit-check':
            from .withholding_review import audit
            print_summary(audit(root, sheet, args.screen, args.reviews, args.output))
        else:
            print_summary(readiness(sheet))
            if args.mode == 'pilot':
                parser.exit(2, 'Matched pilot pending: connect a validated verifier and a pinned common generator.\n')
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
elif args.command == 'evaluation':
    import json
    import sqlite3
    from .evaluation import audit_template, report

    try:
        if args.mode == 'audit-template':
            summary = {'audit_rows': audit_template(args.manifest, args.checkpoint, args.passages, args.output)}
        else:
            summary = report(args.manifest, args.checkpoint, args.output_dir, args.audit)
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.error(str(exc))
    print(json.dumps(summary, indent=2))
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
elif args.command == 'local-demo':
    import json
    from .local_demo import run
    print(json.dumps(run(), indent=2))
elif args.command == 'ai-review-audit':
    import json
    from .ai_review import audit
    try:
        print(json.dumps(audit(args.sheet, args.annotations), indent=2))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
elif args.command == 'retrieval-benchmark':
    import json
    from .retrieval_benchmark import freeze, run
    try:
        if args.benchmark_mode == 'freeze':
            report = freeze(root, args.manifest)
        else:
            report = run(root, args.manifest, args.output)
        print(json.dumps(report, indent=2))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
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
