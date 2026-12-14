-- Starting templates are editable drafts. Publishing and assigning are separate operations.
INSERT INTO attendance_settings(code,kind,name,starts,config) VALUES
('LVPS_0001','leave','事假',DATE '2026-01-01','{"kind":"leave","category":"personal","unit":"hour","quotaPeriod":"year","limitDays":14,"bonus":"manual","bands":[{"upTo":null,"paid":0}],"notice":"","proof":""}'),
('LVSK_0001','leave','普通病假',DATE '2026-01-01','{"kind":"leave","category":"sick","unit":"hour","quotaPeriod":"year","limitDays":30,"bonus":"protect","bands":[{"upTo":null,"paid":50}],"notice":"","proof":""}'),
('LVFC_0001','leave','家庭照顧假',DATE '2026-01-01','{"kind":"leave","category":"family","unit":"hour","quotaPeriod":"year","limitDays":7,"bonus":"protect","bands":[{"upTo":null,"paid":0}],"notice":"","proof":""}'),
('LVMS_0001','leave','生理假',DATE '2026-01-01','{"kind":"leave","category":"menstrual","unit":"day","quotaPeriod":"month","limitDays":1,"bonus":"protect","bands":[{"upTo":null,"paid":50}],"notice":"","proof":""}'),
('DUTY_0001','duty','行銷部固定班',DATE '2026-01-01','{"kind":"duty","mode":"fixed","start":"13:00","end":"22:00","breakStart":"","breakMinutes":60,"week":["work","work","work","work","work","work","work"],"dates":[],"points":[],"leaves":[]}');
