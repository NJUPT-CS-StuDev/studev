-- Actual FrameTimeline only. This is a diagnostic join, not WebView attribution.
WITH actual AS (
  SELECT f.id, f.ts, f.dur, f.upid, p.name AS process_name,
         f.surface_frame_token, f.display_frame_token, f.layer_name,
         f.present_type, f.jank_type,
         CASE WHEN p.name IN ('/system/bin/surfaceflinger','surfaceflinger')
                    AND COALESCE(f.surface_frame_token,0) = 0 AND f.layer_name IS NULL THEN 1 ELSE 0 END AS sf_display
  FROM actual_frame_timeline_slice f LEFT JOIN process p USING (upid)
), candidates AS (
  SELECT display_frame_token, COUNT(*) AS row_count,
         MIN(id) AS display_slice_id, MIN(ts+dur) AS display_present_ns
  FROM actual
  WHERE sf_display = 1 AND display_frame_token > 0 AND dur > 0
    AND present_type IN ('On-time Present','Late Present','Early Present')
  GROUP BY display_frame_token
)
SELECT CASE WHEN a.sf_display=1 THEN 'sf_display'
            WHEN a.surface_frame_token>0 THEN 'surface'
            ELSE 'unclassified' END AS row_kind,
       a.id AS slice_id, a.ts AS start_ns, a.dur AS duration_ns, a.upid, a.process_name,
       a.surface_frame_token, a.display_frame_token, a.layer_name, a.present_type, a.jank_type,
       CASE WHEN a.present_type='Dropped Frame' THEN 'explicit_drop'
            WHEN a.dur<=0 THEN 'incomplete_slice'
            WHEN a.present_type IS NULL OR a.present_type NOT IN ('On-time Present','Late Present','Early Present')
                 THEN 'unproven_presentation'
            WHEN a.sf_display=1 AND a.display_frame_token>0 AND c.row_count=1 THEN 'sf_display_candidate'
            WHEN c.row_count>1 THEN 'ambiguous_display_token'
            WHEN a.surface_frame_token>0 AND c.row_count=1 AND c.display_present_ns>=a.ts THEN 'token_join_candidate'
            ELSE 'no_positive_join' END AS disposition,
       CASE WHEN a.surface_frame_token>0 AND a.dur>0
                 AND a.present_type IN ('On-time Present','Late Present','Early Present')
                 AND c.row_count=1 AND c.display_present_ns>=a.ts THEN c.display_slice_id END AS joined_display_slice_id,
       CASE WHEN a.surface_frame_token>0 AND a.dur>0
                 AND a.present_type IN ('On-time Present','Late Present','Early Present')
                 AND c.row_count=1 AND c.display_present_ns>=a.ts THEN c.display_present_ns END AS joined_display_present_ns,
       CASE WHEN a.sf_display=1 AND a.dur>0 AND a.display_frame_token>0
                 AND a.present_type IN ('On-time Present','Late Present','Early Present')
                 AND c.row_count=1 THEN a.ts+a.dur END AS sf_present_candidate_ns
FROM actual a LEFT JOIN candidates c USING (display_frame_token)
ORDER BY a.ts, a.id;
