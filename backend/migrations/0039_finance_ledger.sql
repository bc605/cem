ALTER TABLE finance_accounts ADD COLUMN kind text NOT NULL DEFAULT 'bank' CHECK(kind IN ('bank','petty'));
ALTER TABLE finance_subjects ADD COLUMN family text NOT NULL DEFAULT 'expense'
 CHECK(family IN ('asset','liability','equity','revenue','expense'));
UPDATE finance_subjects SET family='asset' WHERE code IN ('bank','receivable');
UPDATE finance_subjects SET family='liability' WHERE code='payable';
UPDATE finance_subjects SET family='revenue' WHERE code='revenue';
ALTER TABLE finance_subjects ADD COLUMN company_id int REFERENCES companies;
INSERT INTO finance_subjects(code,name,family) VALUES ('clearing','資金移轉中','asset'),('fee','匯款手續費','expense'),('opening_equity','期初權益','equity');
CREATE TABLE finance_journal_sources(id serial PRIMARY KEY, company_id int NOT NULL REFERENCES companies,
 currency char(3) NOT NULL, description text NOT NULL, reversal_of int UNIQUE REFERENCES finance_vouchers);
ALTER TABLE finance_vouchers ADD COLUMN source_id int REFERENCES finance_journal_sources;
ALTER TABLE finance_vouchers DROP CONSTRAINT finance_vouchers_check, ADD CHECK (
 num_nonnulls(invoice_id,claim_id,source_id)=1 AND ((claim_id IS NOT NULL AND kind IN ('post','payment')) OR
 (invoice_id IS NOT NULL AND kind IN ('receivable','receipt')) OR
 (source_id IS NOT NULL AND kind IN ('transfer_out','transfer_in','journal','opening','reversal'))));
ALTER TABLE finance_payments ADD COLUMN source_id int REFERENCES finance_journal_sources,
 DROP CONSTRAINT finance_payments_check, ADD CHECK(num_nonnulls(invoice_id,claim_id,source_id)=1);
ALTER TABLE finance_payments ADD COLUMN incoming boolean NOT NULL DEFAULT false;
UPDATE finance_payments SET incoming=true WHERE invoice_id IS NOT NULL;
CREATE TABLE finance_category_subjects(company_id int NOT NULL REFERENCES companies, category text NOT NULL,
 subject text NOT NULL REFERENCES finance_subjects, PRIMARY KEY(company_id,category));
CREATE TABLE finance_period_history(company_id int NOT NULL REFERENCES companies,month date NOT NULL,
 actor text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(company_id,month));
CREATE VIEW finance_ledger_lines AS SELECT v.id AS voucher_id,v.business_date,v.kind,
 coalesce(c.company_id,d.company_id,s.company_id) AS company_id,
 coalesce(c.content->>'currency',i.content->>'currency',s.currency) AS currency,
 e.department_id,e.project_id,e.item,e.debit,e.credit,e.amount,v.claim_id,v.invoice_id,v.source_id
 FROM finance_vouchers v JOIN finance_entries e ON e.voucher_id=v.id
 LEFT JOIN expense_claims c ON c.id=v.claim_id LEFT JOIN client_invoices i ON i.id=v.invoice_id
 LEFT JOIN departments d ON d.id=i.department_id LEFT JOIN finance_journal_sources s ON s.id=v.source_id;

CREATE OR REPLACE VIEW finance_dashboard_rows AS
SELECT CASE WHEN c.status='submitted' THEN 'review' WHEN p.claim_id IS NULL THEN 'post' ELSE 'pay' END AS bucket,
 c.id, c.company_id, c.department_id, c.content->>'currency' AS currency,
 coalesce(p.outstanding,(SELECT sum((l->>'amount')::numeric) FROM jsonb_array_elements(c.content->'lines') l)) AS amount,
 '請款單 #' || c.id AS title, 'expense.view' AS permission,
 ARRAY(SELECT c.department_id UNION SELECT (a->>'departmentId')::int
 FROM jsonb_array_elements(c.content->'lines') l,jsonb_array_elements(l->'allocations') a) AS departments
FROM expense_claims c LEFT JOIN finance_payables p ON p.claim_id=c.id
WHERE c.status IN ('submitted','approved') AND coalesce(p.outstanding,1)>0
UNION ALL
SELECT 'receive',i.id,d.company_id,i.department_id,i.content->>'currency',r.outstanding,'對客請款單 #' || i.id,
 'invoice.view',ARRAY[i.department_id]
FROM client_invoices i JOIN departments d ON d.id=i.department_id JOIN finance_receivables r ON r.invoice_id=i.id WHERE r.outstanding>0
UNION ALL
SELECT 'bank',b.id,b.company_id,NULL,b.currency,b.opening+coalesce((SELECT sum(CASE WHEN p.incoming THEN p.amount ELSE -p.amount END)
 FROM finance_payments p WHERE p.account_id=b.id),0),b.name,'bank.view',
 ARRAY(SELECT department_id FROM finance_account_departments WHERE account_id=b.id)
FROM finance_accounts b;


