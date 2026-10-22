from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / '00-manifest/scenarios.json').read_text(encoding='utf-8'))
errors = []
checked = 0


def require(condition: bool, message: str) -> None:
    global checked
    checked += 1
    if not condition:
        errors.append(message)


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except Exception as exc:
        errors.append(f'{path.relative_to(root)}: {exc}')
        return None


require(manifest.get('tax_year') == '2025/26', 'Unexpected tax year')
ids = [item['id'] for item in manifest['scenarios']]
require(len(ids) == len(set(ids)), 'Duplicate scenario ID')

for item in manifest['scenarios']:
    folder = root / item['path']
    expected = read_json(folder / 'expected.json')
    if expected is None:
        continue
    require(expected.get('scenario_id') == item['id'], f'{item["id"]}: ID mismatch')
    for key in ('source_ground_truth', 'acceptable_output', 'pipeline_status',
                'customer_confirmation_required', 'never_reach_tax_claim',
                'input_files', 'result_type'):
        require(key in expected, f'{item["id"]}: missing {key}')
    require((folder / 'README.md').is_file(), f'{item["id"]}: missing README')
    require(bool(expected['input_files']), f'{item["id"]}: no input files')
    for relative in expected['input_files']:
        target = folder / relative
        require(target.is_file(), f'{item["id"]}: missing {relative}')
        if target.suffix.lower() == '.pdf' and target.name not in (
            'renamed-docx-as.pdf', 'zero-byte.pdf'):
            require(target.read_bytes().startswith(b'%PDF-'),
                    f'{item["id"]}: not a real PDF: {relative}')

full = read_json(root / '01-full-journey/01-twelve-month-extraction/expected.json')
if full:
    gt = full['source_ground_truth']
    bank = gt['bank']
    card = gt['card']
    cis = gt['cis']
    require(len(bank) == len(card) == len(cis['statements']) == 12,
            'Full-year specimen must have 12 statements per family')
    require(sum(len(s['transactions']) for s in bank) == 95,
            'Bank corpus must contain 95 transactions')
    require(sum(s['grossPence'] for s in cis['statements']) == 4200000,
            'CIS gross total mismatch')
    require(sum(s['deductedPence'] for s in cis['statements']) == 840000,
            'CIS deduction total mismatch')
    for index, statement in enumerate(bank):
        incoming = sum(t['moneyInPence'] or 0 for t in statement['transactions'])
        outgoing = sum(t['moneyOutPence'] or 0 for t in statement['transactions'])
        require(statement['openingBalancePence'] + incoming - outgoing ==
                statement['closingBalancePence'], f'Bank statement {index+1} does not reconcile')
        if index:
            require(bank[index-1]['closingBalancePence'] == statement['openingBalancePence'],
                    f'Bank statement {index+1} does not chain')
    for index, statement in enumerate(card):
        purchases = sum(t['purchasePence'] or 0 for t in statement['transactions'])
        payments = sum(t['paymentOrCreditPence'] or 0 for t in statement['transactions'])
        require(statement['previousBalancePence'] + purchases - payments ==
                statement['newBalancePence'], f'Card statement {index+1} does not reconcile')
        if index:
            require(card[index-1]['newBalancePence'] == statement['previousBalancePence'],
                    f'Card statement {index+1} does not chain')

for source in root.rglob('*-source.json'):
    doc = read_json(source)
    if not isinstance(doc, dict) or 'opening' not in doc:
        continue
    require(doc['opening'] + doc['totalInPence'] - doc['totalOutPence'] ==
            doc['closingPence'], f'{source.relative_to(root)}: source arithmetic mismatch')

unfamiliar = root / '04-categorization/03-unfamiliar-merchants'
if unfamiliar.exists():
    descriptions = []
    for scenario in unfamiliar.iterdir():
        if not scenario.is_dir():
            continue
        source = read_json(scenario / 'inputs/source.json')
        if source is None:
            continue
        incoming = sum(tx['moneyInPence'] or 0 for tx in source['transactions'])
        outgoing = sum(tx['moneyOutPence'] or 0 for tx in source['transactions'])
        require(source['openingBalancePence'] + incoming - outgoing ==
                source['closingBalancePence'], f'{scenario.name}: unfamiliar-merchant statement does not reconcile')
        descriptions.extend(tx['description'] for tx in source['transactions'][1:])
    require(len(descriptions) == 28, 'Expected 28 unfamiliar merchant narratives')
    require(len(set(descriptions)) == 27,
            'Expected 27 distinct narratives plus the deliberate Rookvale repeat')
    require(descriptions.count('ROOKVALE PIPE AND CABLE') == 2,
            'Rookvale must repeat once across the category and variant cases')
    if full:
        known = {tx['description'] for family in ('bank', 'card')
                 for statement in full['source_ground_truth'][family]
                 for tx in statement['transactions']}
        require(not known.intersection(descriptions), 'Unfamiliar names repeat a full-year fixture narrative')

if len(sys.argv) > 1:
    with zipfile.ZipFile(sys.argv[1]) as archive:
        require(archive.testzip() is None, 'ZIP CRC failure')
        included = set(archive.namelist())
        require('00-manifest/scenarios.json' in included, 'ZIP missing manifest')
        for item in manifest['scenarios']:
            require(f'{item["id"]}/expected.json' in included,
                    f'ZIP missing {item["id"]}/expected.json')

report = f'Scenarios: {len(ids)}\nChecks: {checked}\nErrors: {len(errors)}\n'
if errors:
    report += '\n'.join(f'- {error}' for error in errors) + '\n'
print(report, end='')
sys.exit(1 if errors else 0)
