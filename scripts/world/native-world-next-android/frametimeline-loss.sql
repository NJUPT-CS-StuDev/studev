SELECT name, idx, severity, source, value
FROM stats
WHERE severity='data_loss'
 OR name IN ('traced_buf_trace_writer_packet_loss','traced_buf_chunks_overwritten',
             'traced_buf_chunks_discarded','long_trace_mode_bytes_overwritten')
ORDER BY name, idx;
