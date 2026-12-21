-- VSS_REPAIR_SHARE_V11: JPEG-only desktop sharing, retain legacy cleanup compatibility.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $$
BEGIN
 IF to_regprocedure('public.vss_repair_share_prepare_v10(bigint,integer,text)') IS NULL
 OR to_regprocedure('public.vss_repair_share_paths_v10(uuid,smallint,text)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='vss-repair-report-shares' AND NOT public)
 THEN RAISE EXCEPTION 'Install V10 first'; END IF;
END $$;
ALTER TABLE public.vss_repair_report_shares
 ADD COLUMN images_only boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT vss_share_images_only_jpg CHECK(NOT images_only OR image_format='jpg');
-- Existing ready revisions are retired only when replaced, or at their original expiry.
UPDATE public.vss_repair_report_shares SET status='revoking'
 WHERE status='pending';
CREATE FUNCTION public.vss_repair_share_paths_v11(p_id uuid,p_count smallint,p_format text,p_images_only boolean)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ARRAY(SELECT p_id::text||'/page-'||n::text||'.'||p_format FROM generate_series(1,p_count) n)
 || CASE WHEN p_images_only THEN ARRAY[]::text[] ELSE ARRAY[p_id::text||'/report.pdf',p_id::text||'/report.zip',p_id::text||'/manifest.json'] END
$$;

-- Existing restrictive Storage policies call this helper. Reuse only within the existing order scope.
CREATE OR REPLACE FUNCTION public.vss_repair_share_path_access(p_path text,p_mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
SELECT EXISTS(
 SELECT 1 FROM public.vss_repair_report_shares s
 WHERE s.id::text=split_part(p_path,'/',1)
 AND p_path=ANY(public.vss_repair_share_paths_v11(s.id,s.page_count,s.image_format,s.images_only))
 AND CASE p_mode
  WHEN 'read' THEN
   (s.status='ready' AND s.expires_at>now() AND s.image_format='jpg'
     AND public.vss_repair_share_can_create(s.order_id))
   OR (public.vss_repair_share_can_manage(s.id) AND (
      (s.status='pending' AND s.expires_at>now() AND s.created_at>now()-interval '1 hour')
      OR s.status='revoking'
      OR (s.status='ready' AND s.image_format='png' AND s.expires_at>now())))
  WHEN 'insert' THEN s.images_only AND s.image_format='jpg' AND s.status='pending' AND s.created_by=auth.uid()
    AND s.created_at>now()-interval '1 hour' AND s.expires_at>now()
    AND public.vss_repair_share_can_create(s.order_id)
  WHEN 'delete' THEN s.status='revoking' AND public.vss_repair_share_can_manage(s.id)
  ELSE false END)
$$;

-- Prevent old V7/V8 clients from accumulating snapshots after migration.
REVOKE ALL ON FUNCTION public.vss_repair_share_begin(bigint,integer),
 public.vss_repair_share_finish(uuid), public.vss_repair_share_prepare_v10(bigint,integer,text), public.vss_repair_share_finish_v10(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.vss_repair_share_prepare_v11(p_order_id bigint,p_page_count integer,p_content_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE; reused boolean:=false;
BEGIN
 IF p_page_count IS NULL OR p_page_count NOT BETWEEN 1 AND 3
  OR p_content_hash IS NULL OR p_content_hash !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'Invalid report fingerprint'; END IF;
 IF NOT public.vss_repair_share_can_create(p_order_id) THEN
  RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.cctv_repair_orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR NOT public.vss_repair_share_can_create(p_order_id) THEN
  RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
 END IF;
 SELECT * INTO r FROM public.vss_repair_report_shares
 WHERE order_id=p_order_id AND image_format='jpg' AND status='ready'
 AND images_only AND content_hash=p_content_hash AND page_count=p_page_count
 AND expires_at>now()+interval '10 minutes' FOR UPDATE;
 IF FOUND AND NOT EXISTS(
   SELECT 1 FROM unnest(public.vss_repair_share_paths_v11(r.id,r.page_count,r.image_format,r.images_only)) AS x(path)
   WHERE NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='vss-repair-report-shares' AND o.name=x.path)
 ) THEN
   reused:=true;
 ELSE
   -- Never build another revision while an upload or cleanup for this order is outstanding.
   IF EXISTS(SELECT 1 FROM public.vss_repair_report_shares WHERE order_id=p_order_id AND status IN ('pending','revoking')) THEN
      RAISE EXCEPTION 'Previous snapshot is being prepared or cleaned; retry shortly';
   END IF;
   INSERT INTO public.vss_repair_report_shares(order_id,page_count,image_format,content_hash,images_only)
   VALUES(p_order_id,p_page_count,'jpg',p_content_hash,true) RETURNING * INTO r;
 END IF;
 RETURN jsonb_build_object('id',r.id,'reused',reused,'expires_at',r.expires_at,'server_now',clock_timestamp(),'page_count',r.page_count);
END $$;

CREATE FUNCTION public.vss_repair_share_finish_v11(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE; oid bigint;
BEGIN
 SELECT order_id INTO oid FROM public.vss_repair_report_shares WHERE id=p_id;
 IF oid IS NULL OR NOT public.vss_repair_share_can_create(oid) THEN
  RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.cctv_repair_orders WHERE id=oid FOR UPDATE;
 SELECT * INTO r FROM public.vss_repair_report_shares WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR NOT r.images_only OR r.image_format<>'jpg' OR r.created_by IS DISTINCT FROM auth.uid()
  OR NOT public.vss_repair_share_can_create(r.order_id)
 THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
 IF r.status='ready' THEN RETURN true; END IF;
 IF r.status<>'pending' OR r.created_at<=now()-interval '1 hour' OR r.expires_at<=now()
 THEN RAISE EXCEPTION 'Share not pending'; END IF;
 IF EXISTS(
   SELECT 1 FROM unnest(public.vss_repair_share_paths_v11(r.id,r.page_count,r.image_format,r.images_only)) AS x(path)
   WHERE NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='vss-repair-report-shares' AND o.name=x.path)
 ) THEN RAISE EXCEPTION 'Snapshot incomplete'; END IF;
 -- Activate only after all new files exist; retire only the older share copies.
 UPDATE public.vss_repair_report_shares SET status='revoking'
 WHERE order_id=oid AND id<>p_id AND status='ready';
 UPDATE public.vss_repair_report_shares SET status='ready',ready_at=now() WHERE id=p_id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.vss_repair_share_revoke(p_id uuid)
RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.vss_repair_report_shares%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.vss_repair_report_shares WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR NOT public.vss_repair_share_can_manage(p_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE='42501'; END IF;
 IF r.status='revoked' THEN RETURN ARRAY[]::text[]; END IF;
 UPDATE public.vss_repair_report_shares SET status='revoking' WHERE id=p_id;
 RETURN public.vss_repair_share_paths_v11(r.id,r.page_count,r.image_format,r.images_only);
END $$;

CREATE OR REPLACE FUNCTION public.vss_repair_share_cleanup_take()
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
   RETURNING s.id,s.page_count,s.image_format,s.images_only
 )
 SELECT c.id,public.vss_repair_share_paths_v11(c.id,c.page_count,c.image_format,c.images_only) FROM changed c;
END $$;

REVOKE ALL ON FUNCTION public.vss_repair_share_paths_v11(uuid,smallint,text,boolean),
 public.vss_repair_share_prepare_v11(bigint,integer,text),
 public.vss_repair_share_finish_v11(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_repair_share_prepare_v11(bigint,integer,text),
 public.vss_repair_share_finish_v11(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.vss_repair_share_cleanup_take() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.vss_repair_share_cleanup_take() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
