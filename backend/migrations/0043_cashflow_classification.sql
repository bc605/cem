CREATE TABLE finance_cash_classes(company_id int REFERENCES companies,subject text REFERENCES finance_subjects,
 class text NOT NULL CHECK(class IN ('operating','investing','financing')),PRIMARY KEY(company_id,subject));
CREATE TABLE finance_entry_cash_tags(voucher_id int,item int,class text NOT NULL,PRIMARY KEY(voucher_id,item),
 FOREIGN KEY(voucher_id,item) REFERENCES finance_entries(voucher_id,item));
CREATE FUNCTION record_cash_class() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE business_company int; basis text; category text;
BEGIN
 IF 'bank' NOT IN (NEW.debit,NEW.credit) OR 'clearing' IN (NEW.debit,NEW.credit) THEN RETURN NEW; END IF;
 SELECT l.company_id,CASE WHEN l.kind='payment' THEN orig.debit WHEN l.kind='receipt' THEN orig.credit WHEN l.credit='bank' THEN l.debit ELSE l.credit END INTO business_company,basis
 FROM finance_ledger_lines l LEFT JOIN finance_ledger_lines orig ON orig.item=l.item AND
 ((l.kind='payment' AND orig.kind='post' AND orig.claim_id=l.claim_id) OR (l.kind='receipt' AND orig.kind='receivable' AND orig.invoice_id=l.invoice_id))
 WHERE l.voucher_id=NEW.voucher_id AND l.item=NEW.item;
 SELECT class INTO category FROM finance_cash_classes WHERE company_id=business_company AND subject=basis;
 INSERT INTO finance_entry_cash_tags VALUES(NEW.voucher_id,NEW.item,coalesce(category,'unassigned'));
 RETURN NEW;
END $$;
CREATE TRIGGER finance_tag_cash AFTER INSERT ON finance_entries FOR EACH ROW EXECUTE FUNCTION record_cash_class();
