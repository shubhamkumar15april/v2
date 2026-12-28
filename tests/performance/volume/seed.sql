-- Two years of invented gym history, loaded in bulk. Placeholders in {{braces}} are filled in by volume.mjs, which also
-- refuses any database that is not on this machine. Everybody here is made up: surnames such as "Testwala", addresses
-- at example.test and telephone numbers that all start +91 90000 or +91 90001.
SET session_replication_role = replica;
SET synchronous_commit = off;
SET work_mem = '64MB';
SET search_path = forge, extensions, public;
SELECT setseed(0.42);

CREATE TEMP TABLE cfg AS SELECT {{branches}}::int AS branches, {{members}}::int AS members, {{days}}::int AS days,
  {{staff}}::int AS staff, {{portal}}::int AS portal, (now() AT TIME ZONE 'Asia/Kolkata')::date AS today;

-- Ids look like Forge's own (prefix and 32 hex digits, in no particular order), but can be worked out from a number.
CREATE FUNCTION pg_temp.vid(prefix text, a bigint, b bigint DEFAULT 0, c bigint DEFAULT 0) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT prefix||'_'||md5(prefix||':'||a::text||':'||b::text||':'||c::text) $$;
CREATE FUNCTION pg_temp.at(day date, secs double precision) RETURNS timestamptz
LANGUAGE sql STABLE AS $$ SELECT date_trunc('milliseconds', (day::timestamp AT TIME ZONE 'Asia/Kolkata') + make_interval(secs => secs)) $$;

INSERT INTO branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at,address)
SELECT pg_temp.vid('br',b),'Volume Branch '||b,'Asia/Kolkata','INR','91',4,b=1,1,pg_temp.at(today-days-30,b),b||' Example Street, Testpur'
FROM cfg, generate_series(1,branches) b;
INSERT INTO settings (branch_id,key,value,version,updated_by,updated_at)
SELECT pg_temp.vid('br',b),'policies','{"graceDays":0,"maxFreezeDays":30,"bookingWindowDays":14,"renewalWindowDays":14,"duplicateCheckInMinutes":60}',1,'seed',now()
FROM cfg, generate_series(1,branches) b;

INSERT INTO plans (id,branch_id,name,description,active,version,created_at)
SELECT pg_temp.vid('pl',b,p),pg_temp.vid('br',b),(ARRAY['Monthly','Quarterly','Half-yearly','Annual'])[p],'Volume test plan',true,1,pg_temp.at(today-days-30,p)
FROM cfg, generate_series(1,branches) b, generate_series(1,4) p;
INSERT INTO plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
SELECT pg_temp.vid('pv',b,p),pg_temp.vid('pl',b,p),1,(ARRAY[30,90,180,365])[p],(ARRAY[150000,400000,750000,1300000])[p],'INR',true,30,today-days-30,pg_temp.at(today-days-30,p)
FROM cfg, generate_series(1,branches) b, generate_series(1,4) p;
INSERT INTO trainers (id,branch_id,name,specialty,phone,email,status,version,created_at)
SELECT pg_temp.vid('tr',b,t),pg_temp.vid('br',b),'Trainer '||t||' Testwala','Strength','+9190002'||lpad((b*100+t)::text,5,'0'),'trainer'||t||'.b'||b||'@example.test','active',1,pg_temp.at(today-days-30,t)
FROM cfg, generate_series(1,branches) b, generate_series(1,15) t;

-- One person per member: how long they have been here, on which plan, and whether they left.
CREATE TEMP TABLE person AS
SELECT b,n,pg_temp.vid('mem',b,n) AS id,pg_temp.vid('br',b) AS branch_id,
  today-(random()*(days-1))::int AS joined,1+floor(random()*4)::int AS plan,random() AS leaving,random() AS habit
FROM cfg, generate_series(1,branches) b, generate_series(1,members) n;
INSERT INTO members (id,branch_id,member_code,first_name,last_name,phone,allow_duplicate_phone,email,status,version,created_at,details)
SELECT id,branch_id,'M-'||lpad(((b-1)*members+n)::text,6,'0'),
  (ARRAY['Aarav','Priya','Rahul','Ananya','Vikram','Sneha','Karan','Divya','Rohan','Meera','Arjun','Kavya','Nikhil','Pooja','Sameer','Isha','Manish','Tara','Varun','Zoya'])[1+(n*7+b)%20],
  (ARRAY['Testwala','Samplekar','Demoson','Fakerjee','Mockpur','Dummywal','Placeholder','Trialani','Exampleji','Stubbs'])[1+(n*3+b)%10]||' '||n,
  '+9190000'||lpad((n%100000)::text,5,'0'),false,'member'||n||'.b'||b||'@example.test',
  CASE WHEN leaving>0.97 THEN 'inactive' ELSE 'active' END,1,pg_temp.at(joined,36000+n%20000),'{}'
FROM person, cfg;
INSERT INTO member_sequences (branch_id,last_number) SELECT '*',branches*members FROM cfg
  ON CONFLICT (branch_id) DO UPDATE SET last_number=EXCLUDED.last_number;

-- Memberships follow each other without gaps until the person leaves or the present is reached.
CREATE TEMP TABLE term AS
SELECT p.b,p.n,p.id AS member_id,p.branch_id,p.plan,k,p.habit,
  p.joined+(k-1)*dur AS start_date,p.joined+k*dur-1 AS end_date,
  row_number() OVER (PARTITION BY p.b ORDER BY p.joined+(k-1)*dur,p.n) AS seq,random() AS pay
FROM (SELECT *,(ARRAY[30,90,180,365])[plan] AS dur FROM person) p, cfg,
  LATERAL generate_series(1,greatest(1,ceil((today-joined+1)::numeric/dur*CASE WHEN leaving>0.6 THEN 1-(leaving-0.6) ELSE 1 END)::int)) k
WHERE p.leaving<0.99;
INSERT INTO memberships (id,branch_id,member_id,plan_version_id,previous_membership_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
SELECT pg_temp.vid('ms',b,n,k),branch_id,member_id,pg_temp.vid('pv',b,plan),CASE WHEN k>1 THEN pg_temp.vid('ms',b,n,k-1) END,start_date,end_date,
  CASE WHEN end_date<today THEN 'expired' WHEN habit>0.99 THEN 'frozen' ELSE 'active' END,(ARRAY[150000,400000,750000,1300000])[plan],'INR','seed',pg_temp.at(start_date,40000+n%9000)
FROM term, cfg;
INSERT INTO freezes (id,branch_id,membership_id,start_date,planned_resume_date,remaining_days,status,reason,created_by,created_at)
SELECT pg_temp.vid('frz',b,n,k),branch_id,pg_temp.vid('ms',b,n,k),today-3,today+10,20,'active','Travel','seed',pg_temp.at(today-3,40000)
FROM term, cfg WHERE end_date>=today AND habit>0.99;
INSERT INTO membership_events (id,branch_id,membership_id,event_key,type,occurred_on,actor_user_id,payload,created_at)
SELECT pg_temp.vid('me',b,n,k),branch_id,pg_temp.vid('ms',b,n,k),pg_temp.vid('ms',b,n,k)||':'||CASE WHEN k>1 THEN 'renewed' ELSE 'created' END||':'||start_date,
  CASE WHEN k>1 THEN 'renewed' ELSE 'created' END,start_date,'seed','{}'::jsonb,pg_temp.at(start_date,40000+n%9000) FROM term
UNION ALL
SELECT pg_temp.vid('mx',b,n,k),branch_id,pg_temp.vid('ms',b,n,k),pg_temp.vid('ms',b,n,k)||':expired:'||(end_date+1),'expired',end_date+1,NULL,'{}'::jsonb,pg_temp.at(end_date+1,900)
FROM term, cfg WHERE end_date<today;

INSERT INTO invoices (id,branch_id,member_id,membership_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
SELECT pg_temp.vid('inv',b,n,k),branch_id,member_id,pg_temp.vid('ms',b,n,k),'INV-V-'||lpad(seq::text,6,'0'),start_date,start_date+7,
  CASE WHEN pay<0.96 THEN 'paid' WHEN pay<0.98 THEN 'partially_paid' ELSE 'open' END,(ARRAY[150000,400000,750000,1300000])[plan],'INR',1,'seed',pg_temp.at(start_date,40000+n%9000)
FROM term;
INSERT INTO invoice_lines (id,invoice_id,description,quantity,unit_price_minor,amount_minor,plan_version_id)
SELECT pg_temp.vid('il',b,n,k),pg_temp.vid('inv',b,n,k),'Membership (v1)',1,(ARRAY[150000,400000,750000,1300000])[plan],(ARRAY[150000,400000,750000,1300000])[plan],pg_temp.vid('pv',b,plan) FROM term;
INSERT INTO payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
SELECT pg_temp.vid('pay',b,n,k),branch_id,member_id,(ARRAY[150000,400000,750000,1300000])[plan]/CASE WHEN pay<0.96 THEN 1 ELSE 2 END,'INR',
  (ARRAY['cash','upi_manual','card_manual','bank_transfer'])[1+n%4],pg_temp.at(start_date,40100+n%9000),CASE WHEN n%4=1 THEN 'VOL-'||b||'-'||n||'-'||k END,'seed',pg_temp.at(start_date,40100+n%9000)
FROM term WHERE pay<0.98;
INSERT INTO payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
SELECT pg_temp.vid('pa',b,n,k),branch_id,pg_temp.vid('pay',b,n,k),pg_temp.vid('inv',b,n,k),(ARRAY[150000,400000,750000,1300000])[plan]/CASE WHEN pay<0.96 THEN 1 ELSE 2 END,'seed',pg_temp.at(start_date,40100+n%9000)
FROM term WHERE pay<0.98;
INSERT INTO invoice_sequences (branch_id,financial_year,last_number)
SELECT pg_temp.vid('br',b),y,100000 FROM cfg, generate_series(1,branches) b, generate_series(2020,2035) y;

-- About one member in ten comes in on a given day, most of them early or in the evening.
INSERT INTO attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
SELECT pg_temp.vid('att',b,n,day-DATE '2000-01-01'),branch_id,member_id,at,day,CASE WHEN n%5=0 THEN 'biometric' ELSE 'desk' END,'seed',at
FROM (SELECT t.*,d::date AS day,pg_temp.at(d::date,CASE WHEN random()<0.45 THEN 21600+random()*12000 ELSE 59400+random()*16000 END) AS at
  FROM term t, cfg, LATERAL generate_series(t.start_date::timestamp,least(t.end_date,today-1)::timestamp,interval '1 day') d
  WHERE random()<0.10+0.25*t.habit) visit;
INSERT INTO attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
SELECT pg_temp.vid('att',b,n,today-DATE '2000-01-01'),branch_id,member_id,pg_temp.at(today,300+n%3000),today,'desk','seed',pg_temp.at(today,300+n%3000)
FROM term, cfg WHERE end_date>=today AND start_date<=today AND n%12=0 AND pg_temp.at(today,300+n%3000)<now();
INSERT INTO attendance_checkouts (attendance_id,branch_id,checked_out_at,recorded_by)
SELECT id,branch_id,checked_in_at+interval '70 minutes','seed' FROM attendance, cfg WHERE gym_day<today AND id<'att_4';

-- Twenty classes a day in two rooms, until the end of the booking window.
CREATE TEMP TABLE lesson AS
SELECT b,d,s,pg_temp.vid('cls',b,d,s) AS id,pg_temp.vid('br',b) AS branch_id,today-days+d AS day,
  pg_temp.at(today-days+d,(6+s%10)*3600) AS starts_at,CASE WHEN s<10 THEN 1+s ELSE 11+(s-10)%5 END AS trainer
FROM cfg, generate_series(1,branches) b, generate_series(1,days+14) d, generate_series(0,19) s;
INSERT INTO classes (id,branch_id,name,trainer_id,starts_at,ends_at,capacity,status,version,created_by,created_at)
SELECT id,branch_id,(ARRAY['Yoga','Spin','HIIT','Boxing','Pilates'])[1+s%5],pg_temp.vid('tr',b,trainer),starts_at,starts_at+interval '55 minutes',20,'scheduled',1,'seed',starts_at-interval '20 days'
FROM lesson;
INSERT INTO bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at,cancelled_at)
SELECT pg_temp.vid('bkg',b*100000+d,s,j),branch_id,id,pg_temp.vid('mem',b,1+(d*1009+s*131+j*37)%members),
  CASE WHEN day>=today THEN 'booked' WHEN j=12 THEN 'cancelled' WHEN j=11 THEN 'no_show' ELSE 'attended' END,false,'seed',starts_at-interval '2 days',
  CASE WHEN day<today AND j=12 THEN starts_at-interval '1 day' END
FROM lesson, cfg, generate_series(1,12) j;

INSERT INTO leads (id,branch_id,first_name,last_name,phone,email,source,stage,follow_up_on,owner_user_id,version,created_at,details)
SELECT pg_temp.vid('ld',b,n),pg_temp.vid('br',b),'Lead'||n,'Samplekar','+9190001'||lpad(n::text,5,'0'),'lead'||n||'.b'||b||'@example.test',
  (ARRAY['walk_in','website','referral'])[1+n%3],(ARRAY['new','contacted','trial','won','lost','lost'])[1+n%6],CASE WHEN n%6<3 THEN today+(n%30)-10 END,pg_temp.vid('usr',b,1),1,pg_temp.at(today-(n%days),30000+n),'{}'
FROM cfg, generate_series(1,branches) b, generate_series(1,members/3) n;
INSERT INTO lead_activities (id,branch_id,lead_id,type,note,occurred_at,actor_user_id)
SELECT pg_temp.vid('la',b,n,j),pg_temp.vid('br',b),pg_temp.vid('ld',b,n),'call','Volume test call',pg_temp.at(today-(n%days),40000+n+j),pg_temp.vid('usr',b,1)
FROM cfg, generate_series(1,branches) b, generate_series(1,members/3) n, generate_series(1,2) j;

INSERT INTO expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
SELECT pg_temp.vid('exp',b,d,j),pg_temp.vid('br',b),(ARRAY['rent','utilities','salaries','supplies','repairs'])[j],10000+d*10,'INR',today-d,'Example Supplier '||j,'seed',pg_temp.at(today-d,50000+j)
FROM cfg, generate_series(1,branches) b, generate_series(1,days) d, generate_series(1,5) j;
INSERT INTO inventory_items (id,branch_id,name,category,unit,reorder_threshold,supplier,unit_cost_minor,currency,version,created_at,sale_price_minor)
SELECT pg_temp.vid('itm',b,i),pg_temp.vid('br',b),'Item '||i,'supplies','piece',10,'Example Supplier',5000,'INR',1,pg_temp.at(today-days,i),9900
FROM cfg, generate_series(1,branches) b, generate_series(1,60) i;
INSERT INTO inventory_movements (id,branch_id,item_id,delta,reason,created_by,created_at)
SELECT pg_temp.vid('mv',b,d,j),pg_temp.vid('br',b),pg_temp.vid('itm',b,1+(d*7+j)%60),CASE WHEN j%4=0 THEN 20 ELSE -1 END,CASE WHEN j%4=0 THEN 'restock' ELSE 'sale' END,'seed',pg_temp.at(today-d,45000+j)
FROM cfg, generate_series(1,branches) b, generate_series(1,days) d, generate_series(1,20) j;
INSERT INTO complaints (id,branch_id,member_id,category,priority,subject,details,status,resolution,created_by,created_at,updated_at,resolved_at)
SELECT pg_temp.vid('cmp',b,n),pg_temp.vid('br',b),pg_temp.vid('mem',b,n),'facility','normal','Volume complaint '||n,'Made-up text',CASE WHEN n%20=0 THEN 'open' ELSE 'resolved' END,CASE WHEN n%20<>0 THEN 'Done' END,'seed',pg_temp.at(today-(n%days),n),pg_temp.at(today-(n%days),n),CASE WHEN n%20<>0 THEN pg_temp.at(today-(n%days),n+60) END
FROM cfg, generate_series(1,branches) b, generate_series(1,members/20) n;
INSERT INTO messaging_consents (branch_id,member_id,sms_opt_in,whatsapp_opt_in,email_opt_in,updated_source,updated_by,updated_at)
SELECT branch_id,id,true,true,false,'desk','seed',now() FROM person;
INSERT INTO reminder_jobs (id,branch_id,member_id,channel,template_key,recipient,status,attempt_count,created_by,created_at,sent_at,next_attempt_at)
SELECT pg_temp.vid('rem',b,n,j),branch_id,id,'whatsapp','renewal_due','+9190000'||lpad(n::text,5,'0'),'sent',1,'seed',pg_temp.at(today-j*60,n),pg_temp.at(today-j*60,n+9),pg_temp.at(today-j*60,n)
FROM person, cfg, generate_series(1,3) j;
INSERT INTO renewal_follow_ups (id,branch_id,membership_id,status,outcome,note,created_by,created_at,closed_at)
SELECT pg_temp.vid('rfu',b,n,k),branch_id,pg_temp.vid('ms',b,n,k),'closed','renewed','Volume','seed',pg_temp.at(end_date-5,41000),pg_temp.at(end_date,41000) FROM term, cfg WHERE end_date<today AND n%3=0;
INSERT INTO trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_by,created_at)
SELECT pg_temp.vid('ta',b,n),branch_id,id,pg_temp.vid('tr',b,1+n%15),joined,'seed',pg_temp.at(joined,50000) FROM person WHERE n%3=0;
INSERT INTO consents (id,branch_id,member_id,purpose,granted_at,evidence_note,recorded_by,created_at)
SELECT pg_temp.vid('cns',b,n),branch_id,id,'assessments',pg_temp.at(joined,50000),'Volume','seed',pg_temp.at(joined,50000) FROM person WHERE n%6=0;
INSERT INTO assessments (id,branch_id,member_id,assessed_on,assessor_user_id,measures,consent_id,created_at)
SELECT pg_temp.vid('asm',b,n,j),branch_id,id,joined+j,pg_temp.vid('usr',b,101+n%15),'{"weightKg":70}',pg_temp.vid('cns',b,n),pg_temp.at(joined+j,50000) FROM person, generate_series(1,3) j WHERE n%6=0;
INSERT INTO workout_plans (id,branch_id,member_id,trainer_id,title,created_at)
SELECT pg_temp.vid('wp',b,n),branch_id,id,pg_temp.vid('tr',b,1+n%15),'Volume plan',pg_temp.at(joined,51000) FROM person WHERE n%6=0;
INSERT INTO workout_plan_versions (id,plan_id,version_no,content,created_by,created_at,published_at)
SELECT pg_temp.vid('wpv',b,n,j),pg_temp.vid('wp',b,n),j,'{"days":[]}','seed',pg_temp.at(joined,51000+j),pg_temp.at(joined,51000+j) FROM person, generate_series(1,2) j WHERE n%6=0;
INSERT INTO assets (id,branch_id,asset_tag,name,location,status,version,created_at)
SELECT pg_temp.vid('ast',b,n),pg_temp.vid('br',b),'A-'||n,'Treadmill '||n,'Floor','in_service',1,pg_temp.at(today-days,n) FROM cfg, generate_series(1,branches) b, generate_series(1,150) n;
INSERT INTO maintenance_tasks (id,branch_id,asset_id,description,due_on,status,version,created_by,created_at)
SELECT pg_temp.vid('mt',b,n),pg_temp.vid('br',b),pg_temp.vid('ast',b,1+n%150),'Service',today-n+20,CASE WHEN n>30 THEN 'done' ELSE 'open' END,1,'seed',pg_temp.at(today-days,n) FROM cfg, generate_series(1,branches) b, generate_series(1,1500) n;
INSERT INTO staff_shifts (id,branch_id,user_id,starts_at,ends_at,created_by,created_at)
SELECT pg_temp.vid('sh',b,d,u),pg_temp.vid('br',b),pg_temp.vid('usr',b,u),pg_temp.at(today-d,(6+u%8)*3600),pg_temp.at(today-d,(14+u%8)*3600),'seed',pg_temp.at(today-d,0)
FROM cfg, generate_series(1,branches) b, generate_series(-7,days) d, generate_series(1,staff) u;
INSERT INTO biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at)
SELECT pg_temp.vid('dev',b),pg_temp.vid('br',b),'VOL-'||b,'Door '||b,now(),now() FROM cfg, generate_series(1,branches) b;
INSERT INTO biometric_member_mappings (id,branch_id,member_id,device_serial,external_user_id,created_at,updated_at)
SELECT pg_temp.vid('map',b,n),branch_id,id,'VOL-'||b,n::text,now(),now() FROM person WHERE n%5=0;
INSERT INTO biometric_punch_events (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,member_id,attendance_id,ingest_status,created_at)
SELECT 'pun_'||substr(a.id,5),a.branch_id,'VOL-'||p.b,p.n::text,a.checked_in_at::text,a.checked_in_at,a.member_id,a.id,'admitted',a.checked_in_at
FROM attendance a JOIN person p ON p.id=a.member_id WHERE a.source='biometric' AND a.id<'att_8';

-- Accounts. auth.users stands in for Supabase Auth; volume.mjs opens the sessions.
CREATE TEMP TABLE account AS
SELECT pg_temp.vid('usr',0,0) AS id,'owner.volume@example.test' AS email,'Volume Owner' AS name,'owner' AS role,NULL::text AS member_id,NULL::text AS trainer_id,NULL::int AS b FROM cfg
UNION ALL SELECT pg_temp.vid('usr',b,u),'staff'||u||'.b'||b||'@example.test','Staff '||u||' Demoson',CASE WHEN u<=2 THEN 'manager' ELSE 'reception' END,NULL,NULL,b FROM cfg, generate_series(1,branches) b, generate_series(1,staff) u
UNION ALL SELECT pg_temp.vid('usr',b,100+t),'coach'||t||'.b'||b||'@example.test','Coach '||t||' Testwala','trainer',NULL,pg_temp.vid('tr',b,t),b FROM cfg, generate_series(1,branches) b, generate_series(1,15) t
UNION ALL SELECT pg_temp.vid('usr',b,1000+n),'member'||n||'.b'||b||'@example.test','Portal '||n||' Mockpur','member',id,NULL,b FROM person, cfg WHERE n<=portal AND leaving<=0.97;
INSERT INTO auth.users (id,email) SELECT md5('auth:'||id)::uuid,email FROM account;
INSERT INTO users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,member_id,trainer_id,version,created_at,auth_user_id)
SELECT id,email,name,role,'active',false,0,'seed',member_id,trainer_id,1,now(),md5('auth:'||id)::uuid FROM account;
INSERT INTO user_branches (user_id,branch_id)
SELECT id,pg_temp.vid('br',b) FROM account WHERE b IS NOT NULL
UNION ALL SELECT account.id,pg_temp.vid('br',x) FROM account, cfg, generate_series(1,branches) x WHERE account.b IS NULL;

INSERT INTO audit_events (id,occurred_at,actor_user_id,actor_role,action,entity_type,entity_id,branch_id,metadata,request_id)
SELECT 'aud_'||md5('i'||id),created_at,pg_temp.vid('usr',1,3),'reception','enrollment.created','membership',membership_id,branch_id,jsonb_build_object('memberId',member_id,'invoiceNumber',number),md5(id) FROM invoices
UNION ALL SELECT 'aud_'||md5('p'||id),created_at,pg_temp.vid('usr',1,3),'reception','payment.recorded','payment',id,branch_id,jsonb_build_object('amountMinor',amount_minor,'currency','INR'),md5(id) FROM payments
UNION ALL SELECT 'aud_'||md5('b'||id),created_at,pg_temp.vid('usr',1,3),'reception','booking.created','booking',id,branch_id,'{"status":"booked"}'::jsonb,md5(id) FROM bookings
UNION ALL SELECT 'aud_'||md5('m'||id),created_at,pg_temp.vid('usr',1,3),'reception','member.created','member',id,branch_id,jsonb_build_object('memberCode',member_code),md5(id) FROM members;
INSERT INTO job_checkpoints (id,branch_id,job_type,effective_through_gym_day,updated_at)
SELECT pg_temp.vid('jc',b,t),pg_temp.vid('br',b),(ARRAY['membership_lifecycle','ledger_reconciliation'])[t],today,now() FROM cfg, generate_series(1,branches) b, generate_series(1,2) t;
INSERT INTO announcements (id,branch_id,title,body,audience,publish_at,version,created_by,created_at)
SELECT pg_temp.vid('ann',b,n),pg_temp.vid('br',b),'Notice '||n,'Volume notice',(ARRAY['members','all_staff','trainers'])[1+n%3],pg_temp.at(today-n*7,30000),1,'seed',pg_temp.at(today-n*7,30000) FROM cfg, generate_series(1,branches) b, generate_series(1,60) n;
RESET session_replication_role;
