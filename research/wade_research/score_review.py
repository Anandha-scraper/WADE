"""Score blinded review cases independently; never modify human labels."""
from pathlib import Path
from .calibration import SPAN_MARGIN
from .models import AnswerabilityCandidate
from .review import digest, read_review, save_report


def run(sheet: Path, output: Path):
    rows = read_review(sheet)
    model = AnswerabilityCandidate()
    scores = []
    for i, row in enumerate(rows):
        content_hash = digest(row['question'] + '\0' + row['evidence'])
        scores.append({'case_id': row['case_id'], 'content_sha256': content_hash,
                       'reference_sha256': digest(row['reference_answer']),
                       'answerability_raw_score': model.score(row['question'], row['evidence'])})
        print(f'Scored {i+1}/{len(rows)}', flush=True)
    save_report(output, {'model': model.repository, 'revision': model.revision, 'score_definition': SPAN_MARGIN,
                         'warning': 'Raw span scores for private diagnostics',
                         'scores': scores}, sheet, show=False)
