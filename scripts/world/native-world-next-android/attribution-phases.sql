-- Annotation window discovery only. Never feeds display timestamps.
SELECT s.id AS slice_id, s.ts AS start_ns, s.dur AS duration_ns, s.name AS phase,
       p.upid AS host_upid, p.name AS host_process
FROM slice s
JOIN process_track t ON s.track_id=t.id
JOIN process p ON t.upid = p.upid
WHERE s.name IN ('wvattr.world','wvattr.shell')
  AND p.name='dev.studev.worldnext.smoke'
ORDER BY s.ts, s.id;
