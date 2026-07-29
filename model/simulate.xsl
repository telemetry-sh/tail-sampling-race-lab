<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet
  version="1.0"
  xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
>
  <xsl:output method="text" encoding="UTF-8" />

  <xsl:param name="decision_wait_ms" select="5000" />
  <xsl:param name="error_span_arrival_ms" select="9000" />
  <xsl:param name="traces_per_minute" select="60000" />
  <xsl:param name="error_rate_basis_points" select="250" />
  <xsl:param name="baseline_sample_basis_points" select="100" />
  <xsl:param name="trace_size_bytes" select="16384" />

  <xsl:template match="/scenario">
    <xsl:variable name="total_traces" select="floor(number($traces_per_minute))" />
    <xsl:variable
      name="raw_total_errors"
      select="floor($total_traces * number($error_rate_basis_points) div 10000)"
    />
    <xsl:variable name="total_errors">
      <xsl:choose>
        <xsl:when test="$raw_total_errors &lt; 1">1</xsl:when>
        <xsl:otherwise>
          <xsl:value-of select="$raw_total_errors" />
        </xsl:otherwise>
      </xsl:choose>
    </xsl:variable>
    <xsl:variable
      name="error_visible_at_decision"
      select="number(number($error_span_arrival_ms) &lt;= number($decision_wait_ms))"
    />
    <xsl:variable
      name="visible_errors"
      select="$total_errors * $error_visible_at_decision"
    />
    <xsl:variable name="late_errors" select="$total_errors - $visible_errors" />
    <xsl:variable
      name="baseline_retained_late_errors"
      select="floor($late_errors * number($baseline_sample_basis_points) div 10000)"
    />
    <xsl:variable
      name="retained_errors"
      select="$visible_errors + $baseline_retained_late_errors"
    />
    <xsl:variable name="missing_errors" select="$total_errors - $retained_errors" />
    <xsl:variable
      name="error_coverage_basis_points"
      select="floor($retained_errors * 10000 div $total_errors)"
    />
    <xsl:variable name="late_span_age_ms">
      <xsl:choose>
        <xsl:when test="number($error_span_arrival_ms) &gt; number($decision_wait_ms)">
          <xsl:value-of
            select="number($error_span_arrival_ms) - number($decision_wait_ms)"
          />
        </xsl:when>
        <xsl:otherwise>0</xsl:otherwise>
      </xsl:choose>
    </xsl:variable>
    <xsl:variable name="safe_decision_wait_ms">
      <xsl:choose>
        <xsl:when
          test="number($decision_wait_ms) &gt;= number($error_span_arrival_ms) + 1000"
        >
          <xsl:value-of select="number($decision_wait_ms)" />
        </xsl:when>
        <xsl:otherwise>
          <xsl:value-of select="number($error_span_arrival_ms) + 1000" />
        </xsl:otherwise>
      </xsl:choose>
    </xsl:variable>
    <xsl:variable
      name="buffered_traces"
      select="ceiling($total_traces * number($decision_wait_ms) div 60000)"
    />
    <xsl:variable
      name="buffer_memory_milli_mib"
      select="round($buffered_traces * number($trace_size_bytes) * 1000 div 1048576)"
    />
    <xsl:variable
      name="safe_buffered_traces"
      select="ceiling($total_traces * number($safe_decision_wait_ms) div 60000)"
    />
    <xsl:variable
      name="safe_buffer_memory_milli_mib"
      select="round($safe_buffered_traces * number($trace_size_bytes) * 1000 div 1048576)"
    />
    <xsl:variable
      name="current_sampled_traces"
      select="$visible_errors + floor(($total_traces - $visible_errors) * number($baseline_sample_basis_points) div 10000)"
    />
    <xsl:variable
      name="safe_sampled_traces"
      select="$total_errors + floor(($total_traces - $total_errors) * number($baseline_sample_basis_points) div 10000)"
    />

    <xsl:text>{</xsl:text>
    <xsl:text>"meta":{"lab":"tail-sampling-race-lab","modelLanguage":"XSLT 1.0","scenario":"</xsl:text>
    <xsl:value-of select="@name" />
    <xsl:text>"},</xsl:text>
    <xsl:text>"inputs":{</xsl:text>
    <xsl:text>"decisionWaitMs":</xsl:text>
    <xsl:value-of select="format-number(number($decision_wait_ms), '0')" />
    <xsl:text>,"errorSpanArrivalMs":</xsl:text>
    <xsl:value-of select="format-number(number($error_span_arrival_ms), '0')" />
    <xsl:text>,"tracesPerMinute":</xsl:text>
    <xsl:value-of select="format-number($total_traces, '0')" />
    <xsl:text>,"errorRateBasisPoints":</xsl:text>
    <xsl:value-of select="format-number(number($error_rate_basis_points), '0')" />
    <xsl:text>,"baselineSampleBasisPoints":</xsl:text>
    <xsl:value-of
      select="format-number(number($baseline_sample_basis_points), '0')"
    />
    <xsl:text>,"traceSizeBytes":</xsl:text>
    <xsl:value-of select="format-number(number($trace_size_bytes), '0')" />
    <xsl:text>},</xsl:text>
    <xsl:text>"timeline":{</xsl:text>
    <xsl:text>"rootSpanArrivalMs":0,"decisionAtMs":</xsl:text>
    <xsl:value-of select="format-number(number($decision_wait_ms), '0')" />
    <xsl:text>,"errorSpanArrivalMs":</xsl:text>
    <xsl:value-of select="format-number(number($error_span_arrival_ms), '0')" />
    <xsl:text>,"lateSpanAgeMs":</xsl:text>
    <xsl:value-of select="format-number(number($late_span_age_ms), '0')" />
    <xsl:text>,"raceActive":</xsl:text>
    <xsl:choose>
      <xsl:when test="$error_visible_at_decision = 0">true</xsl:when>
      <xsl:otherwise>false</xsl:otherwise>
    </xsl:choose>
    <xsl:text>},</xsl:text>
    <xsl:text>"results":{</xsl:text>
    <xsl:text>"totalTraces":</xsl:text>
    <xsl:value-of select="format-number($total_traces, '0')" />
    <xsl:text>,"errorSignals":</xsl:text>
    <xsl:value-of select="format-number($total_errors, '0')" />
    <xsl:text>,"preDecisionErrors":</xsl:text>
    <xsl:value-of select="format-number($visible_errors, '0')" />
    <xsl:text>,"retainedErrorTraces":</xsl:text>
    <xsl:value-of select="format-number($retained_errors, '0')" />
    <xsl:text>,"missingErrorTraces":</xsl:text>
    <xsl:value-of select="format-number($missing_errors, '0')" />
    <xsl:text>,"errorTraceCoverageBasisPoints":</xsl:text>
    <xsl:value-of select="format-number($error_coverage_basis_points, '0')" />
    <xsl:text>,"bufferedTraceCount":</xsl:text>
    <xsl:value-of select="format-number($buffered_traces, '0')" />
    <xsl:text>,"bufferMemoryMilliMib":</xsl:text>
    <xsl:value-of select="format-number($buffer_memory_milli_mib, '0')" />
    <xsl:text>,"safeDecisionWaitMs":</xsl:text>
    <xsl:value-of select="format-number(number($safe_decision_wait_ms), '0')" />
    <xsl:text>,"safeBufferedTraceCount":</xsl:text>
    <xsl:value-of select="format-number($safe_buffered_traces, '0')" />
    <xsl:text>,"safeBufferMemoryMilliMib":</xsl:text>
    <xsl:value-of select="format-number($safe_buffer_memory_milli_mib, '0')" />
    <xsl:text>,"memoryDeltaMilliMib":</xsl:text>
    <xsl:value-of
      select="format-number($safe_buffer_memory_milli_mib - $buffer_memory_milli_mib, '0')"
    />
    <xsl:text>,"currentSampledTraces":</xsl:text>
    <xsl:value-of select="format-number($current_sampled_traces, '0')" />
    <xsl:text>,"safeSampledTraces":</xsl:text>
    <xsl:value-of select="format-number($safe_sampled_traces, '0')" />
    <xsl:text>},</xsl:text>
    <xsl:text>"strategies":[</xsl:text>
    <xsl:text>{"id":"current-window","label":"Current decision window","decisionWaitMs":</xsl:text>
    <xsl:value-of select="format-number(number($decision_wait_ms), '0')" />
    <xsl:text>,"retainedErrorTraces":</xsl:text>
    <xsl:value-of select="format-number($retained_errors, '0')" />
    <xsl:text>,"missingErrorTraces":</xsl:text>
    <xsl:value-of select="format-number($missing_errors, '0')" />
    <xsl:text>,"coverageBasisPoints":</xsl:text>
    <xsl:value-of select="format-number($error_coverage_basis_points, '0')" />
    <xsl:text>,"bufferMemoryMilliMib":</xsl:text>
    <xsl:value-of select="format-number($buffer_memory_milli_mib, '0')" />
    <xsl:text>},</xsl:text>
    <xsl:text>{"id":"extended-window","label":"Late-span-aware window","decisionWaitMs":</xsl:text>
    <xsl:value-of select="format-number(number($safe_decision_wait_ms), '0')" />
    <xsl:text>,"retainedErrorTraces":</xsl:text>
    <xsl:value-of select="format-number($total_errors, '0')" />
    <xsl:text>,"missingErrorTraces":0,"coverageBasisPoints":10000,"bufferMemoryMilliMib":</xsl:text>
    <xsl:value-of select="format-number($safe_buffer_memory_milli_mib, '0')" />
    <xsl:text>}],</xsl:text>
    <xsl:text>"finding":"The error signal exists, but its span reaches the tail sampler after the trace decision."</xsl:text>
    <xsl:text>}</xsl:text>
  </xsl:template>
</xsl:stylesheet>
