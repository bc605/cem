CREATE VIEW finance_dashboard_rows AS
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
SELECT 'bank',b.id,b.company_id,NULL,b.currency,b.opening+coalesce((SELECT sum(CASE WHEN p.invoice_id IS NULL THEN -p.amount ELSE p.amount END)
 FROM finance_payments p WHERE p.account_id=b.id),0),b.name,'bank.view',
 ARRAY(SELECT department_id FROM finance_account_departments WHERE account_id=b.id)
FROM finance_accounts b;

