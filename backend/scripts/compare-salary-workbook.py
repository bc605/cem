"""Read-only comparison. Prints aggregate counts only. Requires openpyxl and a built backend."""
import json
import math
from collections import Counter
from pathlib import Path
import subprocess
import sys

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

path = Path(sys.argv[1])
data = load_workbook(path, read_only=True, data_only=True)
formulas = load_workbook(path, read_only=True)
sheet = list(data['12月薪資'].values)
original = list(formulas['12月薪資'].values)
attendance = list(data['考勤'].values)
keys = [get_column_letter(i+1) for i in range(54)]
checks = 'L M O S T U W X Y Z AA AB AG AH AI AJ AK AL AN AO AP AQ AR AT AU BB'.split()
cases, expected, source_rows = [], [], []
skipped = 0
balance_checks = 0
balance_mismatches = Counter()
round_excel = lambda amount: math.floor(amount + .5)

for index, row in enumerate(sheet[4:], 4):
    cells = dict(zip(keys, row))
    if not cells['A'] or not cells['B'] or not str(original[index][25]).startswith('='):
        continue
    amounts = {k: cells[k] or 0 for k in 'M S T U V W X Y Z AA AB AN AO BB'.split()}
    deductions = sum(amounts[k] for k in 'STUVWXY')
    balances = {'Z': amounts['M'] - deductions, 'BB': deductions,
                'AO': amounts['Z'] + amounts['AN'], 'AB': amounts['Z'] - amounts['AA']}
    balance_checks += 1
    balance_mismatches.update(k for k, value in balances.items() if abs(amounts[k] - value) > 0.00001)
    if any(not isinstance(cells[k], (int,float)) for k in ('I','J','K','N','R','AC','AD','AE')):
        skipped += 1
        continue
    number = lambda k: cells[k] or 0
    base, allowance, bonus = map(number, ('K','N','R'))
    days, insured = number('I'), number('J')
    labor_base, health_base, pension_base = map(number, ('AC','AD','AE'))
    full_labor = round_excel(labor_base * .125 * .2)
    health = round_excel(health_base * .0517 * .3)
    ai = str(original[index][34])
    assert ('11.5%' in ai and '0.15%' in ai) or ('11%' in ai and '0.11%' in ai)
    er_labor = round_excel(labor_base * (.115 if '11.5%' in ai else .11) * .7) + round_excel(labor_base * .01 * .7) + round_excel(pension_base * (.0015 if '0.15%' in ai else .0011))
    er_health = round_excel(health_base * .0517 * .6 * 1.56)
    er_pension = round_excel(pension_base * .06)
    leaves = []
    for categories, factor, key in [(('事假','家庭照顧假'),1,'personal'),(('病假','生理假'),.5,'sick')]:
        hours = sum(r[4] for r in attendance if r[0]==cells['B'] and r[3] in categories and isinstance(r[4],(int,float)))
        if hours:
            leaves.append(dict(category=key,minutes=hours*60,amount=round_excel((base+allowance)/30/8*hours*factor)))
    fixed = number('AA')
    items = dict(base=round_excel(base*days/30),meal=round_excel(allowance*days/30),travel=0,bonus=bonus,labor=round_excel(full_labor*insured/30),health=health*(1+min(3,number('AF'))),pension=number('AM'),otherDeduction=number('V'),addition=0,timeDeduction=round_excel(base/30/8/60*number('AV')))
    # The ERP reads a rate table. Construct its equivalent from the workbook rates,
    # without feeding calculated employee results W, X, Y, Z, AN or AO back to it.
    defaults=dict(K=base,N=allowance,I=days,J=insured,adjustedLabor=items['labor'],adjustedHealth=health,
        companyLabor=round_excel(er_labor*insured/30),companyHealth=er_health,companyPension=round_excel(er_pension*insured/30),
        AE=pension_base,AF=number('AF'),advanceRaw=labor_base*.00025*insured/30,AV=number('AV'))
    changes={k:number(k) for k in ('P','Q','AW','AX','AZ')}
    source=dict(id='TEST',name='Test',department='Test',company='Test',days=days,fixedTransfer=fixed,
        mode='薪轉' if str(original[index][26]).startswith('=') else '現金+薪轉',gross=0,deducted=0,net=0,cash=0,transfer=0,employer=0,items=items,leaveItems=leaves)
    source_rows.append(index + 1)
    cases.append([source,defaults,changes])
    expected.append({k:cells[k] for k in checks})
runner = """import {makeSheet} from './dist/payroll-sheet.js';let input='';for await(const b of process.stdin) input+=b; console.log(JSON.stringify(JSON.parse(input).map(args=>makeSheet(...args).cells)));"""
result = subprocess.run(['node','--input-type=module','-e',runner],input=json.dumps(cases),text=True,encoding='utf-8',capture_output=True,check=True,cwd=Path(__file__).resolve().parents[1])
mismatches = Counter()
row_matches = 0
total_matches=0
for sheet_row, actual, reference in zip(source_rows, json.loads(result.stdout), expected, strict=True):
    diff=[k for k in checks if actual[k]!=reference[k]]
    mismatches.update(diff)
    if diff and '--differences' in sys.argv:
        print(json.dumps({'row': sheet_row, 'system_minus_sheet': {k: actual[k] - reference[k] for k in diff}}))
    row_matches += not diff
    total_matches += actual['Z']==reference['Z'] and actual['AO']==reference['AO']
print(json.dumps(dict(rows=len(cases),skipped=skipped,columns=len(checks),row_matches=row_matches,both_totals_match=total_matches,mismatches=mismatches,crossfoot_rows=balance_checks,crossfoot_mismatches=balance_mismatches),ensure_ascii=False))
