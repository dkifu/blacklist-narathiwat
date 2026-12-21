-- VSS_REPAIR_SHARE_V7. Snapshot storage only; never touch original repair evidence.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $$
BEGIN
  IF to_regclass('public.cctv_repair_center_evidence') IS NULL
    OR to_regprocedure('public.vss_center_evidence_can_write(bigint)') IS NULL
    OR to_regprocedure('public.vss_repair_photo_active()') IS NULL
  THEN RAISE EXCEPTION 'Repair photos V6 required'; END IF;
  IF to_regclass('public.vss_repair_report_shares') IS NOT NULL
    OR EXISTS (SELECT 1 FROM storage.buckets WHERE id='vss-repair-report-shares')
  THEN RAISE EXCEPTION 'Report share V7 already exists'; END IF;
END $$;

CREATE TABLE public.vss_repair_report_shares(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id bigint REFERENCES public.cctv_repair_orders(id) ON DELETE SET NULL,
 created_by uuid NOT NULL DEFAULT auth.uid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '60 days',
 page_count smallint NOT NULL CHECK(page_count BETWEEN 1 AND 3),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','revoking','revoked')),
 ready_at timestamptz,
 revoked_at timestamptz
);
CREATE INDEX vss_repair_report_shares_order ON public.vss_repair_report_shares(order_id,created_at DESC);
CREATE INDEX vss_repair_report_shares_cleanup ON public.vss_repair_report_shares(status,expires_at);
ALTER TABLE public.vss_repair_report_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vss_repair_report_shares FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.vss_repair_report_shares TO authenticated,service_role;

-- Explicitly match the authorized repair page scope, not a definer call to an invoker RLS helper.
CREATE FUNCTION public.vss_repair_share_can_create(p_order_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
SELECT EXISTS(
 SELECT 1 FROM public.cctv_repair_orders o JOIN public.profiles p ON p.id=auth.uid()
 WHERE o.id=p_order_id AND p.active IS TRUE
 AND o.status IN ('submitted','accepted','in_progress','completed','closed')
 AND (
 lower(btrim(p.role::text)) IN ('admin','supervisor')
 OR (lower(btrim(p.role::text))='center' AND (
      p.center_id=o.center_id AND p.center_id IN (1,2,4,7,8,9)
      OR (p.center_id=10 AND lower(btrim(p.username::text))='centercctv')
 ))
 OR (lower(btrim(p.role::text))='technician'
     AND lower(btrim(p.repair_team_code::text))=lower(btrim(o.team_code::text))
     AND ((lower(btrim(o.team_code::text))='takbai' AND o.center_id IN (1,7,8))
       OR (lower(btrim(o.team_code::text))='pattani' AND o.center_id IN (2,4,9))))
 )
)
$$;

CREATE FUNCTION public.vss_repair_share_can_manage(p_share_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
SELECT EXISTS(
 SELECT 1 FROM public.vss_repair_report_shares s JOIN public.profiles p ON p.id=auth.uid()
 WHERE s.id=p_share_id AND p.active IS TRUE
 AND (s.created_by=p.id OR lower(btrim(p.role::text))='admin')
)
$$;

CREATE POLICY vss_report_share_read ON public.vss_repair_report_shares FOR SELECT TO authenticated
 USING(public.vss_repair_share_can_manage(id));

CREATE FUNCTION public.vss_repair_share_paths(p_id uuid,p_count smallint)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ARRAY(SELECT p_id::text||'/page-'||n::text||'.png' FROM generate_series(1,p_count) n)
   || ARRAY[p_id::text||'/report.pdf',p_id::text||'/report.zip',p_id::text||'/manifest.json']
$$;

CREATE FUNCTION public.vss_repair_share_path_access(p_path text,p_mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
SELECT EXISTS(
 SELECT 1 FROM public.vss_repair_report_shares s
 WHERE s.id::text=split_part(p_path,'/',1)
   AND p_path=ANY(public.vss_repair_share_paths(s.id,s.page_count))
   AND public.vss_repair_share_can_manage(s.id)
   AND CASE p_mode
     WHEN 'read' THEN (s.status IN ('pending','ready') AND s.expires_at>now()) OR s.status='revoking'
     WHEN 'insert' THEN s.status='pending' AND s.created_by=auth.uid()
        AND s.created_at>now()-interval '1 hour' AND s.expires_at>now()
        AND public.vss_repair_share_can_create(s.order_id)
     WHEN 'delete' THEN s.status='revoking'
     ELSE false END
)
$$;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('vss-repair-report-shares','vss-repair-report-shares',false,52428800,
 ARRAY['image/png','application/pdf','application/zip','application/json']);
CREATE POLICY vss_report_share_select_gate ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id<>'vss-repair-report-shares' OR public.vss_repair_share_path_access(name,'read'));
CREATE POLICY vss_report_share_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id<>'vss-repair-report-shares' OR public.vss_repair_share_path_access(name,'insert'));
CREATE POLICY vss_report_share_update_gate ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'vss-repair-report-shares') WITH CHECK(bucket_id<>'vss-repair-report-shares');
CREATE POLICY vss_report_share_delete_gate ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id<>'vss-repair-report-shares' OR public.vss_repair_share_path_access(name,'delete'));
CREATE POLICY vss_report_share_anon_gate ON storage.objects AS RESTRICTIVE FOR ALL TO anon
 USING(bucket_id<>'vss-repair-report-shares') WITH CHECK(bucket_id<>'vss-repair-report-shares');
CREATE POLICY vss_report_share_select ON storage.objects FOR SELECT TO authenticated USING(bucket_id='vss-repair-report-shares');
CREATE POLICY vss_report_share_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='vss-repair-report-shares');
CREATE POLICY vss_report_share_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='vss-repair-report-shares');

CREATE FUNCTION public.vss_repair_share_begin(p_order_id bigint,p_page_count integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE;
BEGIN
 PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
 IF NOT public.vss_repair_share_can_create(p_order_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
 IF p_page_count IS NULL OR p_page_count NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'Invalid page count'; END IF;
 IF (SELECT count(*) FROM public.vss_repair_report_shares WHERE order_id=p_order_id AND status IN ('pending','ready','revoking') AND expires_at>now())>=20
 THEN RAISE EXCEPTION 'Maximum 20 active shares per order; revoke an old link first'; END IF;
 INSERT INTO public.vss_repair_report_shares(order_id,page_count) VALUES(p_order_id,p_page_count) RETURNING * INTO r;
 RETURN jsonb_build_object('id',r.id,'created_at',r.created_at,'expires_at',r.expires_at,'page_count',r.page_count,'server_now',clock_timestamp());
END $$;

CREATE FUNCTION public.vss_repair_share_finish(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE; v_paths text[];
BEGIN
 SELECT * INTO r FROM public.vss_repair_report_shares WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.created_by<>auth.uid() OR NOT public.vss_repair_share_can_create(r.order_id)
 THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
 IF r.status='ready' THEN RETURN true; END IF;
 IF r.status<>'pending' OR r.created_at<=now()-interval '1 hour' OR r.expires_at<=now() THEN RAISE EXCEPTION 'Share not pending'; END IF;
 v_paths:=public.vss_repair_share_paths(r.id,r.page_count);
 IF EXISTS(SELECT 1 FROM unnest(v_paths) p WHERE NOT EXISTS(
   SELECT 1 FROM storage.objects o WHERE o.bucket_id='vss-repair-report-shares' AND o.name=p))
 THEN RAISE EXCEPTION 'Snapshot incomplete'; END IF;
 UPDATE public.vss_repair_report_shares SET status='ready',ready_at=now() WHERE id=p_id;
 RETURN true;
END $$;

CREATE FUNCTION public.vss_repair_share_revoke(p_id uuid)
RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.vss_repair_report_shares WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR NOT public.vss_repair_share_can_manage(p_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
 IF r.status='revoked' THEN RETURN ARRAY[]::text[]; END IF;
 UPDATE public.vss_repair_report_shares SET status='revoking' WHERE id=p_id;
 RETURN public.vss_repair_share_paths(r.id,r.page_count);
END $$;

CREATE FUNCTION public.vss_repair_share_revoke_done(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.vss_repair_report_shares WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR NOT public.vss_repair_share_can_manage(p_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
 IF r.status='revoked' THEN RETURN true; END IF;
 IF r.status<>'revoking' THEN RAISE EXCEPTION 'Share not marked for removal'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='vss-repair-report-shares' AND split_part(o.name,'/',1)=r.id::text)
 THEN RAISE EXCEPTION 'Snapshot files still exist; retry deletion'; END IF;
 UPDATE public.vss_repair_report_shares SET status='revoked',revoked_at=now() WHERE id=p_id;
 RETURN true;
END $$;

CREATE FUNCTION public.vss_repair_share_remaining(p_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT GREATEST(0,floor(extract(epoch FROM (s.expires_at-clock_timestamp())))::integer-15)
 FROM public.vss_repair_report_shares s
 WHERE s.id=p_id AND s.status='ready' AND public.vss_repair_share_can_manage(s.id)
$$;

-- Server-only cleanup; lock eligible rows before deletion; Storage API removes bytes.
CREATE FUNCTION public.vss_repair_share_cleanup_take()
RETURNS TABLE(share_id uuid,paths text[]) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 RETURN QUERY
 WITH selected AS (
   SELECT s.id FROM public.vss_repair_report_shares s
   WHERE s.status='revoking'
    OR (s.status='pending' AND s.created_at<=now()-interval '1 hour')
    OR (s.status IN ('pending','ready') AND s.expires_at<=now())
   ORDER BY s.created_at LIMIT 100 FOR UPDATE SKIP LOCKED
 ), changed AS (
   UPDATE public.vss_repair_report_shares s SET status='revoking' FROM selected x WHERE s.id=x.id
   RETURNING s.id,s.page_count
 )
 SELECT c.id,public.vss_repair_share_paths(c.id,c.page_count) FROM changed c;
END $$;

CREATE FUNCTION public.vss_repair_share_cleanup_done(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM public.vss_repair_report_shares WHERE id=p_id AND status='revoking' FOR UPDATE;
 IF NOT FOUND THEN
   RETURN EXISTS(SELECT 1 FROM public.vss_repair_report_shares WHERE id=p_id AND status='revoked');
 END IF;
 IF EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='vss-repair-report-shares' AND split_part(o.name,'/',1)=p_id::text)
 THEN RAISE EXCEPTION 'Snapshot files still exist'; END IF;
 UPDATE public.vss_repair_report_shares SET status='revoked',revoked_at=now() WHERE id=p_id;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.vss_repair_share_can_create(bigint),public.vss_repair_share_can_manage(uuid),
 public.vss_repair_share_paths(uuid,smallint),public.vss_repair_share_path_access(text,text),
 public.vss_repair_share_begin(bigint,integer),public.vss_repair_share_finish(uuid),
 public.vss_repair_share_revoke(uuid),public.vss_repair_share_revoke_done(uuid),public.vss_repair_share_remaining(uuid),
 public.vss_repair_share_cleanup_take(),public.vss_repair_share_cleanup_done(uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_repair_share_can_create(bigint),public.vss_repair_share_can_manage(uuid),
 public.vss_repair_share_path_access(text,text),public.vss_repair_share_begin(bigint,integer),
 public.vss_repair_share_finish(uuid),public.vss_repair_share_revoke(uuid),public.vss_repair_share_revoke_done(uuid),public.vss_repair_share_remaining(uuid)
 TO authenticated;
GRANT EXECUTE ON FUNCTION public.vss_repair_share_cleanup_take(),public.vss_repair_share_cleanup_done(uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
